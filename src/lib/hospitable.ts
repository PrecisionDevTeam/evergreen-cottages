/**
 * Hospitable Public API v2 client (server only).
 *
 * Auth: HOSPITABLE_API_TOKEN, a personal access token with Read + Write
 * (my.hospitable.com → Apps → API access → Access tokens). Without it, unit
 * pages fall back to the call-or-text card and nothing here is called.
 *
 * CALENDAR CONVENTION (different from the frozen Hostaway calendar):
 * a Hospitable calendar date is the night that STARTS on that date.
 * 2026-12-11 = the night of Dec 11 → Dec 12. A stay checkIn → checkOut uses
 * the nights checkIn … checkOut − 1. The checkOut date's own entry only
 * matters for its closed_for_checkout flag.
 *
 * Money from Hospitable is in cents ("minor units").
 */

const BASE_URL = "https://public.api.hospitable.com/v2";
const DEFAULT_TIMEOUT_MS = 12_000;

export class HospitableError extends Error {
  /** HTTP status, or 0 for a network error or timeout. */
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`Hospitable API ${status || "network error"}: ${detail}`);
    this.name = "HospitableError";
    this.status = status;
    this.detail = detail;
  }

  /** True when trying again later may work (rate limit, server error, network). */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export function isHospitableConfigured(): boolean {
  return Boolean((process.env.HOSPITABLE_API_TOKEN || "").trim());
}

type QueryValue = string | number | boolean | undefined | (string | number)[];

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(BASE_URL + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        value.forEach((item) => url.searchParams.append(`${key}[]`, String(item)));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

function errorDetail(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const d = data as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof d.message === "string") parts.push(d.message);
  if (typeof d.error === "string") parts.push(d.error);
  if (d.errors && typeof d.errors === "object") {
    for (const [field, messages] of Object.entries(d.errors as Record<string, unknown>)) {
      const list = Array.isArray(messages) ? messages.map(String) : [String(messages)];
      parts.push(`${field}: ${list.join(" ")}`);
    }
  }
  return parts.join(" | ").slice(0, 500);
}

async function hospitableFetch<T>(
  method: "GET" | "POST",
  path: string,
  options: { query?: Record<string, QueryValue>; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const token = (process.env.HOSPITABLE_API_TOKEN || "").trim();
  if (!token) throw new HospitableError(0, "HOSPITABLE_API_TOKEN is not set");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    throw new HospitableError(0, err instanceof Error ? err.message : "request failed");
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new HospitableError(response.status, errorDetail(data) || response.statusText || "request failed");
  }
  return data as T;
}

// ── Small in-memory cache (per server instance) ──────────────────────────

const cache = new Map<string, { expires: number; value: Promise<unknown> }>();

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expires > now) return hit.value as Promise<T>;
  if (cache.size > 500) {
    cache.forEach((entry, k) => {
      if (entry.expires <= now) cache.delete(k);
    });
  }
  const value = load();
  cache.set(key, { expires: now + ttlMs, value });
  // Never cache a failure.
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}

// ── Dates (YYYY-MM-DD, treated as UTC calendar days) ─────────────────────

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// ── Calendar ─────────────────────────────────────────────────────────────

export type NightInfo = {
  /** The night that starts on this date. */
  date: string;
  available: boolean;
  priceCents: number | null;
  /** Minimum nights for a stay that checks in on this date (0 = none set). */
  minStay: number;
  closedForCheckin: boolean;
  closedForCheckout: boolean;
};

type RawCalendarDay = {
  date?: string;
  min_stay?: number | null;
  closed_for_checkin?: boolean | null;
  closed_for_checkout?: boolean | null;
  status?: { available?: boolean | null } | null;
  price?: { amount?: number | null } | null;
};

type RawCalendarResponse = { data?: { days?: RawCalendarDay[] } | RawCalendarDay[] };

const CALENDAR_CHUNK_DAYS = 90;
const CALENDAR_TTL_MS = 5 * 60_000;

async function fetchCalendarChunk(uuid: string, start: string, end: string, timeoutMs?: number): Promise<NightInfo[]> {
  const resp = await hospitableFetch<RawCalendarResponse>("GET", `/properties/${encodeURIComponent(uuid)}/calendar`, {
    query: { start_date: start, end_date: end },
    timeoutMs,
  });
  const raw = resp?.data;
  const days: RawCalendarDay[] = Array.isArray(raw) ? raw : raw?.days ?? [];
  return days
    .filter((d): d is RawCalendarDay & { date: string } => typeof d.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.date))
    .map((d) => ({
      date: d.date,
      available: d.status?.available === true,
      priceCents: typeof d.price?.amount === "number" && d.price.amount > 0 ? Math.round(d.price.amount) : null,
      minStay: typeof d.min_stay === "number" && d.min_stay > 0 ? d.min_stay : 0,
      closedForCheckin: d.closed_for_checkin === true,
      closedForCheckout: d.closed_for_checkout === true,
    }));
}

/**
 * Calendar for [startDate, endDate] inclusive, sorted by date. Cached 5 min;
 * pass fresh: true before taking money or creating a reservation. Pages that
 * can live without it pass a short timeoutMs so a slow Hospitable can't stall them.
 */
export async function getCalendar(
  uuid: string,
  startDate: string,
  endDate: string,
  options: { fresh?: boolean; timeoutMs?: number } = {}
): Promise<NightInfo[]> {
  const load = async () => {
    const chunks: Promise<NightInfo[]>[] = [];
    for (let start = startDate; start <= endDate; start = addDays(start, CALENDAR_CHUNK_DAYS)) {
      const chunkEnd = addDays(start, CALENDAR_CHUNK_DAYS - 1);
      chunks.push(fetchCalendarChunk(uuid, start, chunkEnd < endDate ? chunkEnd : endDate, options.timeoutMs));
    }
    const byDate = new Map<string, NightInfo>();
    (await Promise.all(chunks)).flat().forEach((night) => byDate.set(night.date, night));
    return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  };
  if (options.fresh) return load();
  return cached(`calendar:${uuid}:${startDate}:${endDate}`, CALENDAR_TTL_MS, load);
}

// ── Photos ───────────────────────────────────────────────────────────────

export type HospitableImage = { url: string; thumbnailUrl: string | null; caption: string };

type RawImage = { url?: string; thumbnail_url?: string | null; caption?: string | null; order?: number | null };

export async function getImages(uuid: string, options: { timeoutMs?: number } = {}): Promise<HospitableImage[]> {
  return cached(`images:${uuid}`, 6 * 60 * 60_000, async () => {
    const resp = await hospitableFetch<{ data?: RawImage[] }>("GET", `/properties/${encodeURIComponent(uuid)}/images`, {
      timeoutMs: options.timeoutMs,
    });
    return (resp?.data ?? [])
      .filter((img): img is RawImage & { url: string } => typeof img.url === "string" && img.url.startsWith("https://"))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((img) => ({ url: img.url, thumbnailUrl: img.thumbnail_url || null, caption: img.caption || "" }));
  });
}

// ── Quotes (Hospitable's own price, fee and tax rules) ───────────────────

export type QuoteGuests = { adults: number; children?: number; infants?: number; pets?: number };
export type QuoteLine = { label: string; amountCents: number };
export type HospitableQuote = {
  quoteId: string | null;
  currency: string;
  /** Nightly rates for the stay, before discounts and fees. */
  subTotalCents: number;
  fees: QuoteLine[];
  taxes: QuoteLine[];
  discounts: QuoteLine[];
  totalCents: number;
};

type RawMoneyLine = { amount?: number | null; label?: string | null };
type RawQuoteResponse = {
  data?: {
    quote_id?: string | null;
    currency?: string | null;
    financials?: {
      taxes?: RawMoneyLine[] | null;
      fees?: RawMoneyLine[] | null;
      discounts?: RawMoneyLine[] | null;
      totals?: { sub_total?: RawMoneyLine | null; total?: RawMoneyLine | null } | null;
    } | null;
  };
};

function toLines(lines: RawMoneyLine[] | null | undefined): QuoteLine[] {
  return (lines ?? [])
    .filter((l) => typeof l.amount === "number" && Number.isFinite(l.amount))
    .map((l) => ({ label: String(l.label || "Fee"), amountCents: Math.round(l.amount as number) }));
}

/**
 * Prices a stay with Hospitable's Direct quote. Errors with 4xx when the stay
 * breaks a rule. Cached 3 min per stay so date-picking doesn't hit Hospitable's
 * quote limit (120/min for the account); pass fresh: true to skip the cache.
 */
export async function createQuote(
  uuid: string,
  checkIn: string,
  checkOut: string,
  guests: QuoteGuests,
  options: { fresh?: boolean } = {}
): Promise<HospitableQuote> {
  const key = `quote:${uuid}:${checkIn}:${checkOut}:${guests.adults}:${guests.children ?? 0}:${guests.infants ?? 0}:${guests.pets ?? 0}`;
  const load = () => requestQuote(uuid, checkIn, checkOut, guests);
  return options.fresh ? load() : cached(key, 3 * 60_000, load);
}

async function requestQuote(uuid: string, checkIn: string, checkOut: string, guests: QuoteGuests): Promise<HospitableQuote> {
  const resp = await hospitableFetch<RawQuoteResponse>("POST", `/properties/${encodeURIComponent(uuid)}/quote`, {
    body: {
      checkin_date: checkIn,
      checkout_date: checkOut,
      guests: {
        adults: guests.adults,
        children: guests.children ?? 0,
        infants: guests.infants ?? 0,
        pets: guests.pets ?? 0,
      },
    },
  });
  const data = resp?.data;
  const financials = data?.financials;
  const subTotal = financials?.totals?.sub_total?.amount;
  const total = financials?.totals?.total?.amount;
  if (typeof subTotal !== "number" || typeof total !== "number") {
    throw new HospitableError(502, "quote response had no totals");
  }
  return {
    quoteId: data?.quote_id ?? null,
    currency: String(data?.currency || "USD").toUpperCase(),
    subTotalCents: Math.round(subTotal),
    fees: toLines(financials?.fees),
    taxes: toLines(financials?.taxes),
    discounts: toLines(financials?.discounts),
    totalCents: Math.round(total),
  };
}

// ── Reservations ─────────────────────────────────────────────────────────

export type ManualReservationInput = {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: { adults: number; children: number; infants: number; pets: number };
  guest: { firstName: string; lastName: string; email: string; phone?: string };
  /** All amounts in cents. */
  financials: {
    currency: string;
    accommodation: number;
    cleaningFee?: number;
    petFee?: number;
    passThroughTaxes?: number;
    otherFees?: { label: string; amount: number }[];
  };
  notes?: string;
  reservationCode?: string;
  /** Source label shown in Hospitable, e.g. "Evergreen Cottages website". */
  channel?: string;
};

export type HospitableReservationRef = { id: string; code: string | null; status: string | null };

type RawReservation = {
  id?: string;
  code?: string | null;
  status?: string | null;
  notes?: string | null;
  reservation_status?: { current?: { category?: string | null } | null } | null;
};

function toReservationRef(r: RawReservation | undefined): HospitableReservationRef | null {
  if (!r || typeof r.id !== "string") return null;
  return {
    id: r.id,
    code: r.code ?? null,
    status: r.reservation_status?.current?.category ?? r.status ?? null,
  };
}

/** Creates a manual reservation. Hospitable refuses dates that are already taken. */
export async function createManualReservation(input: ManualReservationInput): Promise<HospitableReservationRef> {
  const f = input.financials;
  const body: Record<string, unknown> = {
    property_id: input.propertyId,
    check_in: input.checkIn,
    check_out: input.checkOut,
    guests: input.guests,
    guest: {
      first_name: input.guest.firstName,
      last_name: input.guest.lastName,
      email: input.guest.email,
      ...(input.guest.phone ? { phone: input.guest.phone } : {}),
    },
    language: "en",
    financials: {
      currency: f.currency,
      accommodation: f.accommodation,
      ...(f.cleaningFee ? { cleaning_fee: f.cleaningFee } : {}),
      ...(f.petFee ? { pet_fee: f.petFee } : {}),
      ...(f.passThroughTaxes ? { pass_through_taxes: f.passThroughTaxes } : {}),
      ...(f.otherFees && f.otherFees.length > 0 ? { other_fees: f.otherFees } : {}),
    },
  };
  if (input.notes) body.notes = input.notes.slice(0, 2000);
  if (input.reservationCode) body.reservation_code = input.reservationCode;
  if (input.channel) body.channel = input.channel;

  const resp = await hospitableFetch<{ data?: RawReservation }>("POST", "/reservations", { body, timeoutMs: 20_000 });
  const ref = toReservationRef(resp?.data);
  if (!ref) throw new HospitableError(502, "reservation response had no id");
  return ref;
}

/**
 * Finds the non-cancelled reservation we made for one booking: same property,
 * checking in on checkIn, with our reservation code or our marker (the Stripe
 * session id) in its notes. Used so a retried webhook never books twice, even
 * if an earlier attempt succeeded without us seeing the response.
 */
export async function findOurReservation(
  uuid: string,
  checkIn: string,
  match: { code: string; marker: string }
): Promise<HospitableReservationRef | null> {
  const resp = await hospitableFetch<{ data?: RawReservation[] }>("GET", "/reservations", {
    query: {
      properties: [uuid],
      start_date: checkIn,
      end_date: checkIn,
      date_query: "checkin",
      per_page: 100,
    },
  });
  const wanted = match.code.toUpperCase();
  for (const r of resp?.data ?? []) {
    const ref = toReservationRef(r);
    if (!ref) continue;
    if ((ref.status || "").toLowerCase().startsWith("cancel")) continue;
    const codeMatches = (ref.code || "").toUpperCase() === wanted;
    const markerMatches = Boolean(match.marker) && (r.notes || "").includes(match.marker);
    if (codeMatches || markerMatches) return ref;
  }
  return null;
}
