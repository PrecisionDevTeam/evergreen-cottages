/**
 * Direct bookings: our own Stripe checkout, then the stay is created in
 * Hospitable as a manual reservation (no Hospitable Direct fee; only Stripe's
 * card fee). Flow:
 *
 *   unit page → POST /api/quote      price from Hospitable (no service fee)
 *             → POST /api/id-upload  ID, selfie and card photos (required)
 *             → POST /api/checkout   re-quote, Stripe Checkout, card AUTHORIZED only
 *   Stripe    → POST /api/webhook    create the Hospitable reservation, then CAPTURE.
 *                                    Dates gone → release the hold (guest not charged).
 *
 * House rules enforced here, on top of Hospitable's calendar rules:
 *   - at least DIRECT_MIN_NIGHTS nights (never below 2: no 1-night stays)
 *   - at most DIRECT_MAX_NIGHTS nights online (longer stays: call or text)
 *   - bookings up to BOOKING_WINDOW_DAYS ahead
 *
 * Prices, fees and taxes come from Hospitable's quote for the property, minus
 * Hospitable Direct's guest "Service fee" (that fee only applies when
 * Hospitable takes the payment). If the quote can't be reached, units with a
 * fallback profile (Evergreen) are priced from the calendar with the same rules.
 */
import { createHash } from "crypto";
import {
  addDays,
  createQuote,
  daysBetween,
  getCalendar,
  HospitableError,
  HospitableQuote,
  isHospitableConfigured,
  NightInfo,
  QuoteLine,
} from "./hospitable";
import { getHospitableUnit } from "./hospitable-properties";
import type { PropertyGroupId } from "./property-groups";
import type { BookingQuote } from "../types";

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || (process.env[name] || "").trim() === "") return fallback;
  return Math.min(max, Math.max(min, raw));
}

/** No 1-night stays, ever. */
export const DIRECT_MIN_NIGHTS = Math.round(envNumber("DIRECT_MIN_NIGHTS", 2, 2, 30));
export const DIRECT_MAX_NIGHTS = Math.round(envNumber("DIRECT_MAX_NIGHTS", 30, 2, 365));
export const BOOKING_WINDOW_DAYS = 365;
/** Optional discount off nightly rates for direct bookings (default 0). Taxes are scaled to match. */
export const DIRECT_DISCOUNT_PERCENT = envNumber("DIRECT_DISCOUNT_PERCENT", 0, 0, 30);

export const BOOKING_PHONE_DISPLAY = "(510) 822-7060";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const GROUP_TIME_ZONES: Partial<Record<PropertyGroupId, string>> = {
  pensacola: "America/Chicago",
  dallas: "America/Chicago",
  "st-louis": "America/Chicago",
  baltimore: "America/New_York",
  "bay-area": "America/Los_Angeles",
  "foothill-rooms": "America/Los_Angeles",
  fresno: "America/Los_Angeles",
};

/**
 * Used only when Hospitable's quote can't be reached. Matches Hospitable's
 * quote for the Evergreen units (checked Nov 2026): $65 cleaning, $50 pet fee
 * per stay, 12.5% tax on nightly rates + cleaning + pet fee.
 */
type FallbackProfile = { cleaningFeeCents: number; petFeeCents: number; taxes: { label: string; percent: number }[] };
const FALLBACK_PROFILES: Partial<Record<PropertyGroupId, FallbackProfile>> = {
  pensacola: {
    cleaningFeeCents: 6500,
    petFeeCents: 5000,
    taxes: [
      { label: "County lodging tax", percent: 5 },
      { label: "State sales tax", percent: 6 },
      { label: "County sales tax", percent: 1.5 },
    ],
  },
};

// ── Types ────────────────────────────────────────────────────────────────

export type QuoteInput = {
  sitePropertyId: number;
  group: PropertyGroupId;
  checkIn: string;
  checkOut: string;
  adults: number;
  children?: number;
  pets?: number;
  /** Unit capacity from the site database, when known. */
  maxGuests?: number | null;
  petsAllowed?: boolean | null;
};

export type FeeLine = { label: string; amountCents: number };

export type DirectQuote = {
  sitePropertyId: number;
  hospitablePropertyId: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  pets: number;
  currency: "USD";
  /** Nightly rates after any Hospitable discount, before our direct discount. */
  accommodationCents: number;
  /** Our direct-booking discount (DIRECT_DISCOUNT_PERCENT), as a positive number. */
  directDiscountCents: number;
  cleaningFeeCents: number;
  petFeeCents: number;
  otherFees: FeeLine[];
  taxes: FeeLine[];
  taxCents: number;
  totalCents: number;
  source: "hospitable_quote" | "calendar_fallback";
};

export type QuoteErrorCode =
  | "invalid"
  | "past"
  | "too_far"
  | "min_nights"
  | "max_nights"
  | "too_many_guests"
  | "no_pets"
  | "not_bookable"
  | "unavailable"
  | "closed_arrival"
  | "closed_departure"
  | "rejected"
  | "upstream";

export class QuoteError extends Error {
  readonly code: QuoteErrorCode;
  readonly retryable: boolean;
  constructor(code: QuoteErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "QuoteError";
    this.code = code;
    this.retryable = retryable;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────

function todayIn(timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function formatDateLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

const sum = (lines: FeeLine[]) => lines.reduce((total, line) => total + line.amountCents, 0);

function wholeCount(value: unknown, min: number, max: number): number | null {
  const n = Number(value ?? 0);
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

// ── Pricing ──────────────────────────────────────────────────────────────

type Priced = {
  accommodationCents: number;
  cleaningFeeCents: number;
  petFeeCents: number;
  otherFees: FeeLine[];
  taxes: FeeLine[];
};

// Hospitable Direct's own guest fee. It isn't charged when we take the payment.
const SERVICE_FEE_RE = /service fee/i;
const CLEANING_RE = /clean/i;
const PET_RE = /\bpet/i;

/** Splits a Hospitable quote into our line items, dropping Hospitable's service fee. */
export function priceFromHospitableQuote(q: HospitableQuote): Priced {
  const allFees = sum(q.fees);
  const taxes = q.taxes.filter((t) => t.amountCents > 0);
  const discount = q.discounts.reduce((total, d) => total + Math.abs(d.amountCents), 0);

  // Work out whether sub_total already has discounts taken off, from the totals.
  let accommodationCents: number;
  if (Math.abs(q.subTotalCents - discount + allFees + sum(q.taxes) - q.totalCents) <= 2) {
    accommodationCents = q.subTotalCents - discount;
  } else if (Math.abs(q.subTotalCents + allFees + sum(q.taxes) - q.totalCents) <= 2) {
    accommodationCents = q.subTotalCents;
  } else {
    throw new HospitableError(502, "quote totals don't add up");
  }

  const fees = q.fees.filter((f) => !SERVICE_FEE_RE.test(f.label) && f.amountCents > 0);
  return {
    accommodationCents,
    cleaningFeeCents: sum(fees.filter((f) => CLEANING_RE.test(f.label))),
    petFeeCents: sum(fees.filter((f) => !CLEANING_RE.test(f.label) && PET_RE.test(f.label))),
    otherFees: fees.filter((f) => !CLEANING_RE.test(f.label) && !PET_RE.test(f.label)),
    taxes,
  };
}

/** Prices a stay from the calendar with a fallback profile (same rules as Hospitable's quote). */
export function priceFromCalendar(nights: NightInfo[], profile: FallbackProfile, pets: number): Priced {
  if (nights.length === 0 || nights.some((n) => n.priceCents === null)) {
    throw new QuoteError("upstream", "missing nightly price", true);
  }
  const accommodationCents = nights.reduce((total, n) => total + (n.priceCents as number), 0);
  const cleaningFeeCents = profile.cleaningFeeCents;
  const petFeeCents = pets > 0 ? profile.petFeeCents : 0;
  const taxable = accommodationCents + cleaningFeeCents + petFeeCents;
  return {
    accommodationCents,
    cleaningFeeCents,
    petFeeCents,
    otherFees: [],
    taxes: profile.taxes.map((t) => ({ label: t.label, amountCents: Math.round((taxable * t.percent) / 100) })),
  };
}

/** Applies the direct discount to nightly rates and scales each tax to the lower taxable amount. */
export function finishPricing(priced: Priced, discountPercent: number): Omit<DirectQuote, "sitePropertyId" | "hospitablePropertyId" | "checkIn" | "checkOut" | "nights" | "adults" | "children" | "pets" | "currency" | "source"> {
  const directDiscountCents = discountPercent > 0 ? Math.round((priced.accommodationCents * discountPercent) / 100) : 0;
  const taxableBefore = priced.accommodationCents + priced.cleaningFeeCents + priced.petFeeCents + sum(priced.otherFees);
  const factor = directDiscountCents > 0 && taxableBefore > 0 ? (taxableBefore - directDiscountCents) / taxableBefore : 1;
  const taxes = priced.taxes.map((t) => ({ label: t.label, amountCents: Math.round(t.amountCents * factor) }));
  const taxCents = sum(taxes);
  const totalCents =
    priced.accommodationCents -
    directDiscountCents +
    priced.cleaningFeeCents +
    priced.petFeeCents +
    sum(priced.otherFees) +
    taxCents;
  return {
    accommodationCents: priced.accommodationCents,
    directDiscountCents,
    cleaningFeeCents: priced.cleaningFeeCents,
    petFeeCents: priced.petFeeCents,
    otherFees: priced.otherFees,
    taxes,
    taxCents,
    totalCents,
  };
}

// ── Quote ────────────────────────────────────────────────────────────────

function notBookable(): QuoteError {
  return new QuoteError(
    "not_bookable",
    `Online booking isn't open for this unit yet. Call or text ${BOOKING_PHONE_DISPLAY} to book.`
  );
}

function upstream(): QuoteError {
  return new QuoteError(
    "upstream",
    `We couldn't load live prices right now. Please try again in a minute, or call or text ${BOOKING_PHONE_DISPLAY}.`,
    true
  );
}

/** True when a unit can be quoted and booked online right now. */
export function isDirectBookable(sitePropertyId: number): boolean {
  return isHospitableConfigured() && getHospitableUnit(sitePropertyId) !== null;
}

/**
 * Checks the stay against Hospitable's live calendar and our house rules,
 * then prices it. Pass fresh: true before taking a payment.
 */
export async function quoteDirectStay(input: QuoteInput, options: { fresh?: boolean } = {}): Promise<DirectQuote> {
  const { checkIn, checkOut } = input;
  if (!DATE_RE.test(checkIn) || !DATE_RE.test(checkOut) || Number.isNaN(Date.parse(checkIn)) || Number.isNaN(Date.parse(checkOut))) {
    throw new QuoteError("invalid", "Please pick valid dates.");
  }
  const adults = wholeCount(input.adults, 1, 30);
  const children = wholeCount(input.children, 0, 20);
  const pets = wholeCount(input.pets, 0, 5);
  if (adults === null || children === null || pets === null) {
    throw new QuoteError("invalid", "Please check the number of guests.");
  }

  const unit = getHospitableUnit(input.sitePropertyId);
  if (!unit || !isHospitableConfigured()) throw notBookable();

  const nights = daysBetween(checkIn, checkOut);
  if (nights <= 0) throw new QuoteError("invalid", "Check-out must be after check-in.");

  const today = todayIn(GROUP_TIME_ZONES[input.group] || "America/Chicago");
  if (checkIn < today) throw new QuoteError("past", "Check-in can't be in the past.");
  if (daysBetween(today, checkOut) > BOOKING_WINDOW_DAYS) {
    throw new QuoteError("too_far", `We take online bookings up to 12 months ahead. Call or text ${BOOKING_PHONE_DISPLAY} for later dates.`);
  }
  if (nights > DIRECT_MAX_NIGHTS) {
    throw new QuoteError("max_nights", `Online bookings are up to ${DIRECT_MAX_NIGHTS} nights. Call or text ${BOOKING_PHONE_DISPLAY} for longer stays.`);
  }
  if (input.maxGuests && input.maxGuests > 0 && adults + children > input.maxGuests) {
    throw new QuoteError("too_many_guests", `This unit sleeps up to ${input.maxGuests} guest${input.maxGuests === 1 ? "" : "s"}.`);
  }
  if (pets > 0 && input.petsAllowed === false) {
    throw new QuoteError("no_pets", "This unit doesn't allow pets.");
  }

  // Live calendar: the nights checkIn … checkOut−1, plus checkOut for its check-out rule.
  let calendar: NightInfo[];
  try {
    calendar = await getCalendar(unit.hospitablePropertyId, checkIn, checkOut, { fresh: options.fresh });
  } catch (err) {
    console.error("DIRECT_QUOTE_CALENDAR_FAILED:", err instanceof Error ? err.message : err);
    throw upstream();
  }
  const byDate = new Map(calendar.map((n) => [n.date, n]));
  const stayNights: NightInfo[] = [];
  for (let i = 0; i < nights; i++) {
    const date = addDays(checkIn, i);
    const night = byDate.get(date);
    if (!night || !night.available) {
      throw new QuoteError("unavailable", `Sorry, the night of ${formatDateLabel(date)} is already booked. Please pick other dates.`);
    }
    stayNights.push(night);
  }
  const arrival = stayNights[0];
  if (arrival.closedForCheckin) {
    throw new QuoteError("closed_arrival", `Check-in isn't available on ${formatDateLabel(checkIn)}. Please pick another day.`);
  }
  if (byDate.get(checkOut)?.closedForCheckout) {
    throw new QuoteError("closed_departure", `Check-out isn't available on ${formatDateLabel(checkOut)}. Please pick another day.`);
  }
  const minNights = Math.max(DIRECT_MIN_NIGHTS, arrival.minStay || 0);
  if (nights < minNights) {
    throw new QuoteError("min_nights", `This stay needs at least ${minNights} nights.`);
  }

  // Price: Hospitable's quote, or the fallback profile if the quote can't be reached.
  let priced: Priced;
  let source: DirectQuote["source"] = "hospitable_quote";
  try {
    const quote = await createQuote(unit.hospitablePropertyId, checkIn, checkOut, { adults, children, pets });
    if (quote.currency !== "USD") throw new HospitableError(502, `unexpected currency ${quote.currency}`);
    priced = priceFromHospitableQuote(quote);
  } catch (err) {
    const status = err instanceof HospitableError ? err.status : 0;
    const ruleRejection = status >= 400 && status < 500 && ![401, 403, 404, 429].includes(status);
    if (ruleRejection) {
      console.warn("DIRECT_QUOTE_REJECTED:", JSON.stringify({ unit: unit.label, checkIn, checkOut, detail: (err as HospitableError).detail }));
      throw new QuoteError("rejected", `These dates can't be booked online. Call or text ${BOOKING_PHONE_DISPLAY} and we'll help.`);
    }
    const profile = FALLBACK_PROFILES[input.group];
    console.error("DIRECT_QUOTE_FAILED:", err instanceof Error ? err.message : err, profile ? "(using calendar pricing)" : "");
    if (!profile) throw upstream();
    try {
      priced = priceFromCalendar(stayNights, profile, pets);
    } catch {
      throw upstream();
    }
    source = "calendar_fallback";
  }

  const pricing = finishPricing(priced, DIRECT_DISCOUNT_PERCENT);
  if (pricing.totalCents < 50) throw upstream();

  return {
    sitePropertyId: input.sitePropertyId,
    hospitablePropertyId: unit.hospitablePropertyId,
    checkIn,
    checkOut,
    nights,
    adults,
    children,
    pets,
    currency: "USD",
    ...pricing,
    source,
  };
}

// ── What the browser sees ────────────────────────────────────────────────

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function toPublicQuote(q: DirectQuote): BookingQuote {
  const lines: BookingQuote["lines"] = [
    { label: `${q.nights} night${q.nights === 1 ? "" : "s"}`, amountCents: q.accommodationCents },
  ];
  if (q.directDiscountCents > 0) {
    lines.push({ label: `Direct booking discount (${DIRECT_DISCOUNT_PERCENT}%)`, amountCents: -q.directDiscountCents });
  }
  if (q.cleaningFeeCents > 0) lines.push({ label: "Cleaning fee", amountCents: q.cleaningFeeCents });
  if (q.petFeeCents > 0) lines.push({ label: "Pet fee", amountCents: q.petFeeCents });
  q.otherFees.forEach((f) => lines.push({ label: f.label, amountCents: f.amountCents }));
  if (q.taxCents > 0) {
    lines.push({
      label: "Taxes",
      amountCents: q.taxCents,
      detail: q.taxes.map((t) => `${t.label} ${money(t.amountCents)}`).join(" · "),
    });
  }
  return {
    checkIn: q.checkIn,
    checkOut: q.checkOut,
    nights: q.nights,
    adults: q.adults,
    children: q.children,
    pets: q.pets,
    nightlyAvgCents: Math.round((q.accommodationCents - q.directDiscountCents) / q.nights),
    lines,
    totalCents: q.totalCents,
  };
}

/** US-style phone to E.164 (+1XXXXXXXXXX); numbers outside the US must start with +. */
export function cleanPhone(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

// ── Reservation codes ────────────────────────────────────────────────────

const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Deterministic Hospitable reservation code for a Stripe Checkout Session, so a
 * retried webhook finds the reservation it already made instead of booking twice.
 */
export function reservationCodeFor(stripeSessionId: string, group: PropertyGroupId): string {
  const hash = createHash("sha256").update(`direct-booking:${stripeSessionId}`).digest();
  let code = group === "pensacola" ? "EGC" : "SWP";
  for (let i = 0; i < 9; i++) code += CODE_ALPHABET[hash[i] % 32];
  return code;
}
