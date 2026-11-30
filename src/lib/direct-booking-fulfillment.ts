/**
 * Finishes a direct booking after Stripe Checkout (see src/lib/direct-booking.ts):
 * create the manual reservation in Hospitable, then capture the card hold.
 * If Hospitable refuses the dates, the hold is released so the guest isn't
 * charged, and staff get an alert to call the guest.
 *
 * Runs from the Stripe webhook (checkout.session.completed) and, as a backstop,
 * from the success page while the booking still shows "confirming". Safe to run
 * any number of times for the same session:
 *   - a processed_stripe_events row claims the session (unique on session id);
 *     a claim left behind by a crashed run is taken over after 2 minutes;
 *   - the Hospitable reservation gets a code derived from the session id, and
 *     its notes carry the session id, so a retry finds it instead of booking twice.
 */
import { prisma } from "./db";
import { getStripe, StripeAccountId, StripeClient } from "./stripe-accounts";
import { createManualReservation, findOurReservation, HospitableError, HospitableReservationRef } from "./hospitable";
import { reservationCodeFor } from "./direct-booking";
import { isGroupId, PropertyGroupId } from "./property-groups";
import { SITES } from "./site";

export type FulfillmentResult = { status: number; body: Record<string, unknown> };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLAIM_STALE_MS = 2 * 60_000;

const DATA_HUB_URL = () => process.env.DATA_HUB_URL || "https://hostaway-data-hub-production-ffd2.up.railway.app";

/** SMS to Noah (+ Jamie for "direct-booking") and a Discord post, via the data hub. Never throws. */
export async function notifyDataHub(payload: Record<string, unknown>): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`${DATA_HUB_URL()}/webhooks/service-payment`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.WEBHOOK_SECRET || ""}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("DATA_HUB_NOTIFY_FAILED:", err instanceof Error ? err.message : "Unknown");
  } finally {
    clearTimeout(timeoutId);
  }
}

// One "still retrying" alert per booking per server instance.
const retryAlertsSent = new Set<string>();

function isRetryableStripeError(err: unknown): boolean {
  const type = (err as { type?: string } | null)?.type || "";
  return type === "StripeConnectionError" || type === "StripeAPIError" || type === "StripeRateLimitError";
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Claims the session for this run. Returns false when another run has it (or
 * finished it). A claim older than 2 minutes whose payment is still only
 * authorized and unmarked belongs to a run that died; it's taken over.
 */
async function claimSession(sessionId: string, paymentIntentId: string, stripe: StripeClient): Promise<boolean> {
  try {
    await prisma.processedStripeEvent.create({
      data: { stripe_session_id: sessionId, event_type: "direct_booking" },
    });
    return true;
  } catch (e: unknown) {
    if ((e as { code?: string })?.code !== "P2002") throw e;
  }
  const existing = await prisma.processedStripeEvent.findUnique({ where: { stripe_session_id: sessionId } });
  if (!existing || Date.now() - new Date(existing.processed_at).getTime() < CLAIM_STALE_MS) return false;
  const pi = await stripe.paymentIntents.retrieve(paymentIntentId).catch(() => null);
  if (!pi || pi.status !== "requires_capture" || (pi.metadata && pi.metadata.bookingStatus)) return false;
  // Compare-and-set so only one run takes over.
  const taken = await prisma.processedStripeEvent.updateMany({
    where: { stripe_session_id: sessionId, processed_at: existing.processed_at },
    data: { processed_at: new Date() },
  });
  if (taken.count === 1) console.warn("DIRECT_BOOKING_CLAIM_TAKEN_OVER:", sessionId);
  return taken.count === 1;
}

/** Books the stay in Hospitable and captures the card. See the file comment. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fulfillDirectBooking(session: any, account: StripeAccountId): Promise<FulfillmentResult> {
  const stripe = getStripe(account);
  const meta: Record<string, string> = session.metadata || {};
  const paymentIntentId: string | undefined =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (
    meta.type !== "direct_booking" ||
    session.status !== "complete" ||
    !paymentIntentId ||
    !meta.hospitablePropertyId ||
    !DATE_RE.test(meta.checkIn || "") ||
    !DATE_RE.test(meta.checkOut || "")
  ) {
    console.error("DIRECT_BOOKING_BAD_SESSION:", session.id);
    return { status: 200, body: { received: true } };
  }

  if (!(await claimSession(session.id, paymentIntentId, stripe))) {
    console.log("DIRECT_BOOKING_ALREADY_CLAIMED:", session.id);
    return { status: 200, body: { received: true } };
  }

  const releaseClaim = () =>
    prisma.processedStripeEvent.delete({ where: { stripe_session_id: session.id } }).catch(() => {});
  const retryLater = async (reason: string): Promise<FulfillmentResult> => {
    await releaseClaim();
    console.error("DIRECT_BOOKING_RETRY:", JSON.stringify({ sessionId: session.id, reason }));
    return { status: 500, body: { error: "Booking not finished — will retry" } };
  };

  try {
    return await processDirectBooking(session, meta, paymentIntentId, account, stripe, retryLater);
  } catch (err) {
    // Unexpected error: release the claim so the next try starts over.
    await releaseClaim();
    throw err;
  }
}

async function processDirectBooking(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: any,
  meta: Record<string, string>,
  paymentIntentId: string,
  account: StripeAccountId,
  stripe: StripeClient,
  retryLater: (reason: string) => Promise<FulfillmentResult>
): Promise<FulfillmentResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let paymentIntent: any;
  try {
    paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
  } catch (err) {
    return retryLater(`retrieve payment: ${err instanceof Error ? err.message : "error"}`);
  }
  if (paymentIntent.status === "succeeded") {
    console.log("DIRECT_BOOKING_ALREADY_CAPTURED:", session.id);
    return { status: 200, body: { received: true } };
  }
  if (paymentIntent.status !== "requires_capture") {
    console.warn("DIRECT_BOOKING_NOT_AUTHORIZED:", JSON.stringify({ sessionId: session.id, status: paymentIntent.status }));
    return { status: 200, body: { received: true } };
  }

  const group: PropertyGroupId = isGroupId(meta.propertyGroup || "") ? (meta.propertyGroup as PropertyGroupId) : "pensacola";
  const code = reservationCodeFor(session.id, group);
  const customer = session.customer_details || {};
  const email: string = customer.email || session.customer_email || "";
  const guestName = `${meta.firstName || ""} ${meta.lastName || ""}`.trim() || customer.name || "Guest";
  const amountCents: number = paymentIntent.amount ?? session.amount_total ?? 0;
  const guests = (Number(meta.adults) || 1) + (Number(meta.children) || 0);
  const siteName = SITES[meta.site === "precision" ? "precision" : "evergreen"].name;
  const alertBase = {
    guestName,
    guestEmail: email,
    guestPhone: meta.phone || customer.phone || "",
    propertyName: meta.propertyName || "",
    unitLabel: "",
    checkInDate: meta.checkIn,
    quantity: "1",
    stripeSessionId: session.id,
  };

  const lookup = async (): Promise<HospitableReservationRef | null> => {
    try {
      return await findOurReservation(meta.hospitablePropertyId, meta.checkIn, { code, marker: session.id });
    } catch (err) {
      console.warn("DIRECT_BOOKING_LOOKUP_FAILED:", err instanceof Error ? err.message : err);
      return null;
    }
  };

  // 1. Made by an earlier attempt? Otherwise create it.
  let reservation = await lookup();
  if (!reservation) {
    let otherFees: { label: string; amount: number }[] = [];
    try {
      otherFees = (JSON.parse(meta.otherFees || "[]") as [string, number][])
        .filter(([label, amount]) => typeof label === "string" && Number.isFinite(amount) && amount > 0)
        .map(([label, amount]) => ({ label, amount }));
    } catch {
      otherFees = [];
    }
    const accommodation = (Number(meta.accommodationCents) || 0) - (Number(meta.directDiscountCents) || 0);
    try {
      reservation = await createManualReservation({
        propertyId: meta.hospitablePropertyId,
        checkIn: meta.checkIn,
        checkOut: meta.checkOut,
        guests: {
          adults: Number(meta.adults) || 1,
          children: Number(meta.children) || 0,
          infants: 0,
          pets: Number(meta.pets) || 0,
        },
        guest: {
          firstName: meta.firstName || guestName,
          lastName: meta.lastName || "",
          email,
          phone: meta.phone || undefined,
        },
        financials: {
          currency: "USD",
          accommodation,
          cleaningFee: Number(meta.cleaningCents) || 0,
          petFee: Number(meta.petCents) || 0,
          passThroughTaxes: Number(meta.taxCents) || 0,
          otherFees,
        },
        reservationCode: code,
        channel: `${siteName} website`,
        notes: [
          `PAID ${money(amountCents)} by card through Stripe (${account === "pensacola" ? "Pensacola Ventures" : "Precision Management Services"}). Do not request payment.`,
          `Booked on the ${siteName} website. Stripe session ${session.id}, payment ${paymentIntent.id}.`,
          `ID, selfie and card photos uploaded (ref ${meta.bookingRef || "?"}): check the names match.`,
          meta.occasion ? `Occasion: ${meta.occasion}.` : "",
        ].filter(Boolean).join("\n"),
      });
    } catch (err) {
      const status = err instanceof HospitableError ? err.status : 0;
      const detail = err instanceof HospitableError ? err.detail : err instanceof Error ? err.message : "error";
      // The create may have worked even though we didn't see the answer.
      reservation = await lookup();
      if (!reservation) {
        // 401/403/404 = token or setup problem; retry once it's fixed rather than refunding.
        const retryable = !(err instanceof HospitableError) || err.retryable || [401, 403, 404].includes(status);
        if (retryable) {
          if (!retryAlertsSent.has(session.id)) {
            retryAlertsSent.add(session.id);
            await notifyDataHub({
              ...alertBase,
              serviceName: "BOOKING NOT CONFIRMED YET-retrying",
              serviceId: "direct-booking-attention",
              amount: amountCents / 100,
              flightInfo: `Hospitable ${status || "down"}. Card on hold, not charged`,
            });
          }
          return retryLater(`hospitable ${status}: ${detail}`);
        }

        // Hospitable refused the booking (dates taken or a rule): release the hold.
        console.error("DIRECT_BOOKING_REFUSED:", JSON.stringify({ sessionId: session.id, status, detail }));
        let released = true;
        try {
          await stripe.paymentIntents.cancel(paymentIntent.id);
        } catch (cancelErr) {
          released = false;
          console.error("DIRECT_BOOKING_RELEASE_FAILED:", cancelErr instanceof Error ? cancelErr.message : cancelErr);
        }
        await stripe.paymentIntents
          .update(paymentIntent.id, { metadata: { bookingStatus: "failed", failureReason: detail.slice(0, 450) } })
          .catch(() => {});
        await notifyDataHub({
          ...alertBase,
          serviceName: released ? "BOOKING FAILED-card NOT charged" : "BOOKING FAILED-RELEASE CARD HOLD",
          serviceId: "direct-booking-failed",
          amount: amountCents / 100,
          flightInfo: `${meta.checkIn} to ${meta.checkOut}. Call guest`,
        });
        return { status: 200, body: { received: true } };
      }
    }
  }

  console.log("DIRECT_BOOKING_RESERVED:", JSON.stringify({
    sessionId: session.id,
    reservationId: reservation.id,
    code: reservation.code || code,
    propertyName: meta.propertyName,
    checkIn: meta.checkIn,
    checkOut: meta.checkOut,
  }));

  // 2. Charge the card.
  try {
    await stripe.paymentIntents.capture(paymentIntent.id);
  } catch (err) {
    const latest = await stripe.paymentIntents.retrieve(paymentIntent.id).catch(() => null);
    if (latest?.status !== "succeeded") {
      if (isRetryableStripeError(err)) return retryLater(`capture: ${err instanceof Error ? err.message : "error"}`);
      console.error("DIRECT_BOOKING_CAPTURE_FAILED:", JSON.stringify({ sessionId: session.id, error: err instanceof Error ? err.message : "error" }));
      await stripe.paymentIntents
        .update(paymentIntent.id, { metadata: { bookingStatus: "capture_failed", hospitableReservationId: reservation.id } })
        .catch(() => {});
      await notifyDataHub({
        ...alertBase,
        serviceName: "BOOKED BUT CARD NOT CHARGED",
        serviceId: "direct-booking-attention",
        amount: amountCents / 100,
        flightInfo: `Hospitable ${reservation.code || code}: collect or cancel`,
      });
      return { status: 200, body: { received: true } };
    }
  }

  // 3. Note it on the payment (the success page reads this) and tell the team.
  await stripe.paymentIntents
    .update(paymentIntent.id, {
      metadata: {
        bookingStatus: "confirmed",
        hospitableReservationId: reservation.id,
        reservationCode: reservation.code || code,
      },
    })
    .catch((err: unknown) => console.warn("DIRECT_BOOKING_METADATA_FAILED:", err instanceof Error ? err.message : err));

  await notifyDataHub({
    ...alertBase,
    serviceName: `Direct Booking PAID ${money(amountCents)}`,
    serviceId: "direct-booking",
    amount: amountCents / 100,
    flightInfo: `${meta.nights || "?"}n · ${guests}g${Number(meta.pets) ? ` · ${meta.pets} pet` : ""} · ${reservation.code || code}`,
  });
  console.log("DIRECT_BOOKING_CONFIRMED:", JSON.stringify({ sessionId: session.id, amount: amountCents / 100 }));
  return { status: 200, body: { received: true } };
}
