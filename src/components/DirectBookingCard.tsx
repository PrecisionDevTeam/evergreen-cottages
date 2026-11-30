import Link from "next/link";
import { forwardRef, useEffect, useMemo, useState } from "react";
import type { BookingNight, BookingQuote } from "../types";

/**
 * Direct booking card for a unit page (see src/lib/direct-booking.ts).
 * Dates → live quote → guest details → ID, selfie and card photos → Stripe.
 *
 * Calendar rule: a date's entry is the night that starts that day. A date can
 * be a check-in when its night is free; a later date can be the check-out when
 * every night in between is free, even if its own night is booked.
 */

const PHONE_DISPLAY = "(510) 822-7060";
const PHONE_TEL = "tel:+15108227060";
const PHONE_SMS = "sms:+15108227060";

type Props = {
  propertyId: number;
  propertyName: string;
  maxGuests: number;
  petsAllowed: boolean;
  nights: BookingNight[];
  minNights: number;
  maxNights: number;
  fromPrice: number | null;
  initialCheckIn?: string;
  initialCheckOut?: string;
  initialGuests?: number;
};

type PhotoKind = "id" | "selfie" | "card";

const PHOTO_SLOTS: { kind: PhotoKind; title: string; hint: string; capture: "user" | "environment" }[] = [
  { kind: "id", title: "Government ID", hint: "Driver's license or passport, front side, all text readable.", capture: "environment" },
  { kind: "selfie", title: "Selfie", hint: "Your face, well lit, no hat or sunglasses. We match it to your ID.", capture: "user" },
  { kind: "card", title: "Payment card", hint: "The card you'll pay with. Cover the card number; your name must show.", capture: "environment" },
];

const OCCASIONS: [string, string][] = [
  ["", "Just a getaway"],
  ["work", "Work trip"],
  ["military", "Military / NAS"],
  ["medical", "Medical visit"],
  ["birthday", "Birthday"],
  ["anniversary", "Anniversary"],
  ["honeymoon", "Honeymoon"],
  ["graduation", "Graduation"],
  ["family_reunion", "Family reunion"],
  ["girls_trip", "Girls trip"],
  ["guys_trip", "Guys trip"],
  ["other", "Other"],
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function shortDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function dollars(cents: number): string {
  const value = cents / 100;
  return `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function newBookingRef(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(20);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Shrinks a phone photo to a JPEG data URL (max 1600px) so uploads stay small. */
async function resizePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("unreadable"));
      el.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function CheckIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
    </svg>
  );
}

function PhoneIcon({ className = "w-4 h-4 mr-1.5" }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
    </svg>
  );
}

// ── Calendar ─────────────────────────────────────────────────────────────

type CalendarProps = {
  nights: BookingNight[];
  checkIn: string;
  checkOut: string;
  minNights: number;
  maxNights: number;
  onChange: (checkIn: string, checkOut: string, hint: string) => void;
};

function NightCalendar({ nights, checkIn, checkOut, minNights, maxNights, onChange }: CalendarProps) {
  const byDate = useMemo(() => new Map(nights.map((n) => [n.date, n])), [nights]);
  const [today, setToday] = useState("");
  useEffect(() => setToday(localToday()), []);

  const firstMonth = (checkIn || today || nights[0]?.date || "").slice(0, 7);
  const lastMonth = (nights[nights.length - 1]?.date || firstMonth).slice(0, 7);
  const [month, setMonth] = useState("");
  const shown = month || firstMonth;

  const minFor = (start: string) => Math.max(minNights, byDate.get(start)?.minStay || 0);

  const canCheckIn = (date: string) => {
    const n = byDate.get(date);
    return Boolean(n && n.available && !n.closedForCheckin && (!today || date >= today));
  };

  const checkoutState = (date: string): "ok" | "short" | "no" => {
    if (!checkIn || date <= checkIn) return "no";
    const count = daysBetween(checkIn, date);
    if (count > maxNights) return "no";
    for (let i = 0; i < count; i++) {
      const n = byDate.get(addDays(checkIn, i));
      if (!n || !n.available) return "no";
    }
    if (byDate.get(date)?.closedForCheckout) return "no";
    return count < minFor(checkIn) ? "short" : "ok";
  };

  const pickingCheckout = Boolean(checkIn && !checkOut);

  const handleClick = (date: string) => {
    if (pickingCheckout) {
      const state = checkoutState(date);
      if (state === "ok") return onChange(checkIn, date, "");
      if (state === "short") return onChange(checkIn, "", `This stay needs at least ${minFor(checkIn)} nights.`);
    }
    if (canCheckIn(date)) onChange(date, "", "");
  };

  if (!shown) return null;
  const [year, monthNum] = shown.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, monthNum - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const lead = firstDay.getUTCDay();
  const monthLabel = firstDay.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const stepMonth = (delta: number) => {
    const d = new Date(Date.UTC(year, monthNum - 1 + delta, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const canPrev = shown > (today || nights[0]?.date || "").slice(0, 7);
  const canNext = shown < lastMonth;

  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${shown}-${String(d).padStart(2, "0")}`);

  return (
    <div className="mb-3">
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => stepMonth(-1)} disabled={!canPrev} className="p-2 rounded-lg hover:bg-sand-100 disabled:opacity-30" aria-label="Previous month">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
        </button>
        <div className="text-sm font-semibold text-ocean-600">{monthLabel}</div>
        <button type="button" onClick={() => stepMonth(1)} disabled={!canNext} className="p-2 rounded-lg hover:bg-sand-100 disabled:opacity-30" aria-label="Next month">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[10px] text-sand-400 mb-1">
        {WEEKDAYS.map((w) => <div key={w}>{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((date, i) => {
          if (!date) return <div key={`blank-${i}`} />;
          const night = byDate.get(date);
          const isPast = Boolean(today) && date < today;
          const asCheckout = pickingCheckout ? checkoutState(date) : "no";
          const selectable = !isPast && (asCheckout !== "no" || canCheckIn(date));
          const isStart = date === checkIn;
          const isEnd = date === checkOut;
          const inRange = Boolean(checkIn && checkOut && date > checkIn && date < checkOut);
          const freeNight = Boolean(night?.available) && !isPast;
          const classes = isStart || isEnd
            ? "bg-ocean-500 text-white"
            : inRange
              ? "bg-ocean-50 text-ocean-700"
              : selectable
                ? "hover:bg-ocean-50 text-ocean-700"
                : "text-sand-300";
          return (
            <button
              key={date}
              type="button"
              disabled={!selectable && !isStart}
              onClick={() => handleClick(date)}
              aria-label={`${shortDate(date)}${freeNight ? "" : ", booked"}${isStart ? ", check-in" : ""}${isEnd ? ", check-out" : ""}`}
              className={`h-11 rounded-lg flex flex-col items-center justify-center text-xs transition-colors ${classes} ${!freeNight && !isStart && !isEnd && !inRange ? "line-through decoration-sand-300" : ""}`}
            >
              <span className="font-medium">{Number(date.slice(8))}</span>
              {freeNight && night?.price && !isStart && !isEnd && (
                <span className={`text-[9px] ${inRange ? "text-ocean-500" : "text-sand-400"}`}>${Math.round(night.price)}</span>
              )}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-sand-400 mt-2">
        {pickingCheckout ? "Now pick your check-out date." : "Pick your check-in date."} {minNights}-night minimum.
      </p>
    </div>
  );
}

// ── Call-to-book fallback ────────────────────────────────────────────────

export function CallToBookCard({ fromPrice, reason }: { fromPrice: number | null; reason?: string }) {
  return (
    <div className="bg-white border border-sand-200 rounded-2xl p-5 shadow-sm">
      {fromPrice ? (
        <div className="text-2xl font-bold text-ocean-500 mb-1 font-serif">
          <span className="text-base font-normal text-sand-400">from </span>${fromPrice}
          <span className="text-base font-normal text-sand-400">/night</span>
        </div>
      ) : null}
      <h2 className="text-lg font-semibold text-ocean-600 mb-1 font-serif">Book this unit</h2>
      <p className="text-sm text-sand-500 mb-4">
        {reason || "Call or text us and we'll check your dates and book you in."}
      </p>
      <div className="flex gap-2">
        <a href={PHONE_TEL} className="flex-1 flex items-center justify-center py-3 rounded-xl bg-ocean-500 text-white font-semibold text-sm hover:bg-ocean-600">
          <PhoneIcon />Call
        </a>
        <a href={PHONE_SMS} className="flex-1 flex items-center justify-center py-3 rounded-xl border border-ocean-500 text-ocean-600 font-semibold text-sm hover:bg-ocean-50">
          Text {PHONE_DISPLAY}
        </a>
      </div>
    </div>
  );
}

// ── The card ─────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const DirectBookingCard = forwardRef<HTMLDivElement, Props>(function DirectBookingCard(props, ref) {
  const { propertyId, propertyName, maxGuests, petsAllowed, nights, minNights, maxNights, fromPrice } = props;

  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [dateHint, setDateHint] = useState("");
  const [guests, setGuests] = useState(1);
  const [pets, setPets] = useState(0);

  const [quote, setQuote] = useState<BookingQuote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [occasion, setOccasion] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);

  const [bookingRef, setBookingRef] = useState("");
  const [receipts, setReceipts] = useState<Partial<Record<PhotoKind, string>>>({});
  const [uploading, setUploading] = useState<PhotoKind | null>(null);
  const [uploadError, setUploadError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  useEffect(() => setBookingRef(newBookingRef()), []);

  // Dates from the search page (?checkIn=&checkOut=&guests=), if they're valid here.
  useEffect(() => {
    const { initialCheckIn: ci, initialCheckOut: co, initialGuests: g } = props;
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (ci && co && dateRe.test(ci) && dateRe.test(co) && co > ci) {
      setCheckIn(ci);
      setCheckOut(co);
    }
    if (g && g > 0) setGuests(Math.min(g, Math.max(1, maxGuests)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialCheckIn, props.initialCheckOut, props.initialGuests]);

  // Live quote whenever the stay changes.
  useEffect(() => {
    setSubmitError("");
    if (!checkIn || !checkOut) {
      setQuote(null);
      setQuoteError("");
      setQuoteLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError("");
      try {
        const res = await fetch("/api/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ propertyId, checkIn, checkOut, adults: guests, pets }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (data.ok) {
          setQuote(data.quote as BookingQuote);
        } else {
          setQuote(null);
          setQuoteError(data.error || "These dates can't be booked online.");
        }
      } catch {
        if (!controller.signal.aborted) {
          setQuote(null);
          setQuoteError("We couldn't load the price. Please try again.");
        }
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [propertyId, checkIn, checkOut, guests, pets]);

  const detailsReady = firstName.trim().length > 0 && lastName.trim().length > 0 && EMAIL_RE.test(email.trim());
  const allPhotos = PHOTO_SLOTS.every((slot) => Boolean(receipts[slot.kind]));
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneOk = phone.trim().startsWith("+") ? phoneDigits.length >= 8 : phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith("1"));
  const canPay = Boolean(quote) && !quoteLoading && detailsReady && phoneOk && allPhotos && acceptTerms && !submitting && Boolean(bookingRef);

  const handlePhoto = async (kind: PhotoKind, file: File | undefined) => {
    if (!file) return;
    if (!detailsReady) {
      setUploadError("Please enter your name and email first.");
      return;
    }
    setUploadError("");
    setUploading(kind);
    try {
      const photo = await resizePhoto(file);
      const res = await fetch("/api/id-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photo,
          kind,
          bookingRef,
          guestName: `${firstName.trim()} ${lastName.trim()}`,
          guestEmail: email.trim(),
          propertyName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.receipt) {
        setReceipts((prev) => ({ ...prev, [kind]: data.receipt as string }));
      } else {
        setUploadError(data.error || "Upload failed. Please try again.");
      }
    } catch {
      setUploadError("We couldn't read that photo. Please try again or use a different photo.");
    } finally {
      setUploading(null);
    }
  };

  const handlePay = async () => {
    if (!canPay || !quote) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId,
          checkIn,
          checkOut,
          adults: guests,
          pets,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          occasion: occasion || undefined,
          acceptTerms,
          bookingRef,
          idReceipts: receipts,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.url) {
        window.location.href = data.url as string;
        return;
      }
      setSubmitError(data.error || `Checkout failed. Please call or text ${PHONE_DISPLAY}.`);
    } catch {
      setSubmitError(`Connection error. Please try again or call or text ${PHONE_DISPLAY}.`);
    }
    setSubmitting(false);
  };

  const inputClass = "w-full border border-sand-200 rounded-lg px-3 py-2 text-sm text-ocean-700 bg-sand-50 focus:ring-2 focus:ring-ocean-500 outline-none";

  return (
    <div ref={ref} id="book" className="bg-white border border-sand-200 rounded-2xl p-5 shadow-sm scroll-mt-24">
      <div className="text-2xl font-bold text-ocean-500 mb-0.5 font-serif">
        {quote ? (
          <>{dollars(quote.nightlyAvgCents).replace(/\.00$/, "")}<span className="text-base font-normal text-sand-400">/night avg</span></>
        ) : fromPrice ? (
          <><span className="text-base font-normal text-sand-400">from </span>${fromPrice}<span className="text-base font-normal text-sand-400">/night</span></>
        ) : (
          <span className="text-lg">Check availability</span>
        )}
      </div>
      <p className="text-xs text-sand-400 mb-4">Live availability. Cleaning fee and taxes shown before you pay.</p>

      <NightCalendar
        nights={nights}
        checkIn={checkIn}
        checkOut={checkOut}
        minNights={minNights}
        maxNights={maxNights}
        onChange={(ci, co, hint) => {
          setCheckIn(ci);
          setCheckOut(co);
          setDateHint(hint);
        }}
      />
      {dateHint && <p className="text-xs text-coral-500 mb-2">{dateHint}</p>}

      <div className="flex gap-2 mb-3 text-xs">
        <div className={`flex-1 rounded-lg p-2 border ${checkIn ? "border-ocean-500 bg-ocean-50" : "border-sand-200"}`}>
          <div className="text-sand-400 text-[10px]">Check-in</div>
          <div className="font-medium text-ocean-600">{checkIn ? shortDate(checkIn) : "Select"}</div>
        </div>
        <div className={`flex-1 rounded-lg p-2 border ${checkOut ? "border-ocean-500 bg-ocean-50" : "border-sand-200"}`}>
          <div className="text-sand-400 text-[10px]">Check-out</div>
          <div className="font-medium text-ocean-600">{checkOut ? shortDate(checkOut) : "Select"}</div>
        </div>
      </div>

      <div className="flex gap-2 mb-3">
        <label className="flex-1 text-[10px] text-sand-400">
          Guests
          <select value={guests} onChange={(e) => setGuests(parseInt(e.target.value, 10))} className={`${inputClass} mt-0.5`}>
            {Array.from({ length: Math.max(1, maxGuests) }, (_, i) => (
              <option key={i + 1} value={i + 1}>{i + 1} {i === 0 ? "guest" : "guests"}</option>
            ))}
          </select>
        </label>
        {petsAllowed && (
          <label className="flex-1 text-[10px] text-sand-400">
            Pets
            <select value={pets} onChange={(e) => setPets(parseInt(e.target.value, 10))} className={`${inputClass} mt-0.5`}>
              <option value={0}>No pets</option>
              <option value={1}>1 pet</option>
              <option value={2}>2 pets</option>
            </select>
          </label>
        )}
      </div>

      {quoteLoading && <p className="text-xs text-sand-400 mb-3">Getting the live price…</p>}
      {quoteError && !quoteLoading && <p className="text-sm text-coral-500 mb-3">{quoteError}</p>}

      {quote && !quoteLoading && (
        <div className="border-t border-sand-100 pt-3 mb-4 space-y-1.5 text-sm">
          {quote.lines.map((line, i) => (
            <div key={`${line.label}-${i}`}>
              <div className="flex justify-between text-sand-600 text-xs">
                <span>{line.label}</span>
                <span>{dollars(line.amountCents)}</span>
              </div>
              {line.detail && <div className="text-[10px] text-sand-400">{line.detail}</div>}
            </div>
          ))}
          <div className="flex justify-between font-semibold text-ocean-500 pt-1.5 border-t border-sand-100">
            <span>Total</span>
            <span>{dollars(quote.totalCents)}</span>
          </div>
        </div>
      )}

      {quote && !quoteLoading && (
        <div className="border-t border-sand-100 pt-4 space-y-3">
          <h3 className="text-sm font-semibold text-ocean-600">Your details</h3>
          <div className="flex gap-2">
            <input className={inputClass} placeholder="First name" autoComplete="given-name" maxLength={50} value={firstName} onChange={(e) => setFirstName(e.target.value)} aria-label="First name" />
            <input className={inputClass} placeholder="Last name" autoComplete="family-name" maxLength={50} value={lastName} onChange={(e) => setLastName(e.target.value)} aria-label="Last name" />
          </div>
          <input className={inputClass} type="email" placeholder="Email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
          <input className={inputClass} type="tel" placeholder="Mobile phone" autoComplete="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Mobile phone" />
          <select className={inputClass} value={occasion} onChange={(e) => setOccasion(e.target.value)} aria-label="Reason for your stay">
            {OCCASIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>

          <div className="rounded-xl border border-coral-400 bg-coral-500/10 p-3">
            <p className="text-xs font-bold text-coral-600 mb-1">
              YOU CAN&apos;T COMPLETE YOUR BOOKING WITHOUT SENDING A VALID GOVERNMENT ID.
            </p>
            <p className="text-[11px] text-coral-600">
              For everyone&apos;s safety we need three photos: your ID, a selfie, and the card you pay with (number covered, name showing). The name on the card must match the ID.
            </p>
          </div>

          <div className="space-y-2">
            {PHOTO_SLOTS.map((slot) => {
              const done = Boolean(receipts[slot.kind]);
              const busy = uploading === slot.kind;
              return (
                <label
                  key={slot.kind}
                  className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer ${done ? "border-evergreen-300 bg-evergreen-50" : "border-sand-200 hover:border-ocean-300"} ${!detailsReady || uploading ? "opacity-60" : ""}`}
                >
                  <input
                    type="file"
                    accept="image/*"
                    capture={slot.capture}
                    className="sr-only"
                    disabled={!detailsReady || Boolean(uploading)}
                    onChange={(e) => {
                      handlePhoto(slot.kind, e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <span className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${done ? "bg-evergreen-500 text-white" : "bg-sand-100 text-sand-400"}`}>
                    {done ? <CheckIcon /> : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                    )}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-ocean-700">{slot.title}</span>
                    <span className="block text-[11px] text-sand-500">{busy ? "Uploading…" : done ? "Uploaded. Tap to retake." : slot.hint}</span>
                  </span>
                </label>
              );
            })}
            {!detailsReady && <p className="text-[11px] text-sand-400">Enter your name and email to add photos.</p>}
            {uploadError && <p className="text-xs text-coral-500">{uploadError}</p>}
          </div>

          <label className="flex items-start gap-2 text-[11px] text-sand-600">
            <input type="checkbox" className="mt-0.5" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />
            <span>
              I agree to the <strong>Firm cancellation policy</strong> (full refund if cancelled 30+ days before check-in, 50% refund 7–30 days before, no refund within 7 days), the house rules, and the{" "}
              <Link href="/terms" className="underline text-ocean-600" target="_blank">terms</Link>.
            </span>
          </label>

          {submitError && <p className="text-sm text-coral-500">{submitError}</p>}

          <button
            type="button"
            onClick={handlePay}
            disabled={!canPay}
            className={`w-full py-3.5 rounded-xl font-semibold transition-colors ${canPay ? "bg-ocean-500 text-white hover:bg-ocean-600" : "bg-sand-200 text-sand-400 cursor-not-allowed"}`}
          >
            {submitting ? "Opening secure payment…" : `Continue to payment — ${dollars(quote.totalCents)}`}
          </button>
          <p className="text-[11px] text-sand-400 text-center">
            Your card is authorized now and charged once your booking is confirmed. If the dates were just taken, you&apos;re not charged.
          </p>
        </div>
      )}

      <div className="mt-4 pt-4 border-t border-sand-100">
        <a href={PHONE_TEL} className="flex items-center justify-center text-sm text-ocean-500 font-medium hover:text-coral-500 transition-colors">
          <PhoneIcon />Questions? Call or text {PHONE_DISPLAY}
        </a>
      </div>
    </div>
  );
});

export default DirectBookingCard;
