import { NextApiRequest, NextApiResponse } from "next";
import { getGroup, groupForProperty } from "../../lib/property-groups";
import { getStripe } from "../../lib/stripe-accounts";
import { SITE } from "../../lib/site";
import { getHiddenGroups, getPropertyWithOverride } from "../../lib/db";
import { verifyOrigin, rateLimit } from "../../lib/api-security";
import { BOOKING_PHONE_DISPLAY, cleanPhone, formatDateLabel, QuoteError, quoteDirectStay } from "../../lib/direct-booking";
import { getHospitableUnit } from "../../lib/hospitable-properties";
import { hasAllIdReceipts, isValidBookingRef } from "../../lib/id-receipts";

/**
 * Direct booking checkout (see src/lib/direct-booking.ts).
 *
 * Re-prices the stay against Hospitable's live calendar, checks that all three
 * ID photos were uploaded, then opens a Stripe Checkout Session in the unit's
 * Stripe account (Pensacola Ventures for Evergreen, Precision for the rest).
 * The card is only AUTHORIZED here; /api/webhook captures it once the
 * reservation exists in Hospitable, or releases it if the dates are gone.
 */

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,24}$/;

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 50);
}

const OCCASIONS = new Set([
  "birthday", "anniversary", "honeymoon", "graduation", "family_reunion",
  "babymoon", "girls_trip", "guys_trip", "retirement", "work", "military", "medical", "other",
]);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 8)) return;

  const body = req.body || {};
  const id = Number(body.propertyId);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) {
    return res.status(400).json({ error: "Invalid property" });
  }

  const firstName = cleanName(body.firstName);
  const lastName = cleanName(body.lastName);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
  const phone = cleanPhone(body.phone);
  if (!firstName || !lastName) return res.status(400).json({ error: "Please enter your first and last name." });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Please enter a valid email address." });
  if (!phone) return res.status(400).json({ error: "Please enter a valid mobile number." });
  if (body.acceptTerms !== true) {
    return res.status(400).json({ error: "Please agree to the cancellation policy and house rules." });
  }
  if (!isValidBookingRef(body.bookingRef) || !hasAllIdReceipts(body.idReceipts, body.bookingRef)) {
    return res.status(400).json({
      error: "PLEASE UPLOAD YOUR GOVERNMENT ID, A SELFIE AND A PHOTO OF YOUR PAYMENT CARD. YOU CAN'T COMPLETE YOUR BOOKING WITHOUT THEM.",
    });
  }
  const occasion = typeof body.occasion === "string" && OCCASIONS.has(body.occasion) ? body.occasion : "";

  try {
    const property = await getPropertyWithOverride(id);
    const group = property ? groupForProperty(property) : null;
    if (!property || !group || (await getHiddenGroups()).has(group)) {
      return res.status(404).json({ error: "Property not found" });
    }

    let quote;
    try {
      quote = await quoteDirectStay(
        {
          sitePropertyId: id,
          group,
          checkIn: String(body.checkIn || ""),
          checkOut: String(body.checkOut || ""),
          adults: Number(body.adults ?? 1),
          children: Number(body.children ?? 0),
          pets: Number(body.pets ?? 0),
          maxGuests: property.person_capacity,
          petsAllowed: property.pets_allowed,
        },
        { fresh: true }
      );
    } catch (err) {
      if (err instanceof QuoteError) {
        return res.status(err.code === "upstream" ? 503 : 409).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const account = getGroup(group).stripeAccount;
    const stripe = getStripe(account);
    const unitName = property.name;
    const guestCount = quote.adults + quote.children;
    const dates = `${formatDateLabel(quote.checkIn)} – ${formatDateLabel(quote.checkOut)}, ${quote.checkOut.slice(0, 4)}`;
    const stayDescription = `${quote.nights} nights · ${guestCount} guest${guestCount === 1 ? "" : "s"}${quote.pets ? ` · ${quote.pets} pet${quote.pets === 1 ? "" : "s"}` : ""}`;
    const coverPhoto = getHospitableUnit(id)?.coverPhoto;

    type Line = { name: string; description?: string; amount: number; image?: string | null };
    const lines: Line[] = [
      {
        name: `${unitName} | ${dates}`,
        description: quote.directDiscountCents > 0 ? `${stayDescription} · direct booking discount included` : stayDescription,
        amount: quote.accommodationCents - quote.directDiscountCents,
        image: coverPhoto,
      },
      { name: "Cleaning fee", amount: quote.cleaningFeeCents },
      { name: "Pet fee", amount: quote.petFeeCents },
      ...quote.otherFees.map((f) => ({ name: f.label, amount: f.amountCents })),
      {
        name: "Taxes",
        description: quote.taxes.map((t) => `${t.label} $${(t.amountCents / 100).toFixed(2)}`).join(" · "),
        amount: quote.taxCents,
      },
    ].filter((line) => line.amount > 0);

    const lineTotal = lines.reduce((total, line) => total + line.amount, 0);
    if (lineTotal !== quote.totalCents) {
      console.error("CHECKOUT_TOTAL_MISMATCH:", lineTotal, quote.totalCents);
      return res.status(500).json({ error: `Checkout failed. Please call or text ${BOOKING_PHONE_DISPLAY}.` });
    }

    const metadata: Record<string, string> = {
      type: "direct_booking",
      v: "1",
      site: SITE.id,
      stripeAccount: account,
      propertyId: String(id),
      propertyGroup: group,
      hospitablePropertyId: quote.hospitablePropertyId,
      propertyName: unitName.slice(0, 200),
      checkIn: quote.checkIn,
      checkOut: quote.checkOut,
      nights: String(quote.nights),
      adults: String(quote.adults),
      children: String(quote.children),
      pets: String(quote.pets),
      firstName,
      lastName,
      phone,
      bookingRef: body.bookingRef,
      accommodationCents: String(quote.accommodationCents),
      directDiscountCents: String(quote.directDiscountCents),
      cleaningCents: String(quote.cleaningFeeCents),
      petCents: String(quote.petFeeCents),
      otherFees: JSON.stringify(quote.otherFees.map((f) => [f.label.slice(0, 40), f.amountCents])).slice(0, 500),
      taxCents: String(quote.taxCents),
      taxes: JSON.stringify(quote.taxes.map((t) => [t.label.slice(0, 40), t.amountCents])).slice(0, 500),
      totalCents: String(quote.totalCents),
      priceSource: quote.source,
      occasion,
    };

    const query = new URLSearchParams({ checkIn: quote.checkIn, checkOut: quote.checkOut, guests: String(guestCount) });
    // Typed loosely on purpose: this API version accepts fields the bundled SDK types lag on.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session = await (stripe.checkout.sessions as any).create({
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: email,
      billing_address_collection: "required",
      line_items: lines.map((line) => ({
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: line.amount,
          product_data: {
            name: line.name.slice(0, 250),
            ...(line.description ? { description: line.description.slice(0, 500) } : {}),
            ...(line.image ? { images: [line.image] } : {}),
          },
        },
      })),
      payment_intent_data: {
        // Authorize now, capture after the reservation exists in Hospitable.
        capture_method: "manual",
        description: `${unitName} | ${dates} | ${stayDescription}`.slice(0, 1000),
        receipt_email: email,
        metadata,
      },
      metadata,
      custom_text: {
        submit: {
          message:
            "Your card is authorized now and charged as soon as your booking is confirmed, usually within a minute. " +
            "If the dates were just taken, the hold is released and you are not charged. Firm cancellation policy.",
        },
      },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      // Hardcoded per-site origins (never NEXT_PUBLIC_BASE_URL — it pointed at the Railway URL).
      success_url: `${SITE.origin}/booking/success?session_id={CHECKOUT_SESSION_ID}&acct=${account}`,
      cancel_url: `${SITE.origin}/properties/${id}?${query.toString()}`,
    });

    console.log("DIRECT_CHECKOUT_STARTED:", JSON.stringify({
      sessionId: session.id,
      propertyId: id,
      checkIn: quote.checkIn,
      checkOut: quote.checkOut,
      totalCents: quote.totalCents,
      priceSource: quote.source,
      stripeAccount: account,
    }));
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error("CHECKOUT_FAILED:", error instanceof Error ? error.message : error);
    return res.status(500).json({ error: `Checkout failed. Please try again or call or text ${BOOKING_PHONE_DISPLAY}.` });
  }
}
