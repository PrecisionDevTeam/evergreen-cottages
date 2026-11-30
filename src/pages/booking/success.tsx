import { GetServerSideProps } from "next";
import Link from "next/link";
import { useRouter } from "next/router";
import { useState, useRef, useEffect } from "react";
import Layout from "../../components/Layout";
import { SITE } from "../../lib/site";
import { getStripe, isStripeAccountId, retrieveCheckoutSession } from "../../lib/stripe-accounts";
import { fulfillDirectBooking } from "../../lib/direct-booking-fulfillment";

/** Direct booking (card hold → Hospitable reservation → capture). See src/lib/direct-booking.ts. */
type DirectProps = {
  kind: "direct";
  state: "confirmed" | "pending" | "failed";
  propertyName: string;
  propertyId: string;
  checkIn: string;
  checkOut: string;
  nights: string;
  guests: string;
  total: string;
  firstName: string;
  guestEmail: string;
  reservationCode: string;
};

type Props = {
  kind?: "legacy";
  propertyName: string;
  checkIn: string;
  checkOut: string;
  guests: string;
  nights: string;
  total: string;
  guestName: string;
  guestEmail: string;
  sessionId: string;
};

export default function BookingSuccess(props: Props | DirectProps) {
  if (props.kind === "direct") return <DirectBookingResult {...props} />;
  return <LegacyBookingSuccess {...props} />;
}

function formatLong(date: string): string {
  return new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function CheckIcon({ className = "w-4 h-4 text-evergreen-500 mt-0.5 flex-shrink-0" }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
    </svg>
  );
}

const MAX_STATUS_CHECKS = 20;

function DirectBookingResult(p: DirectProps) {
  const router = useRouter();
  const [checks, setChecks] = useState(0);

  // While the webhook books the stay in Hospitable, re-check every few seconds.
  useEffect(() => {
    if (p.state !== "pending" || checks >= MAX_STATUS_CHECKS) return;
    const timer = setTimeout(() => {
      setChecks((c) => c + 1);
      router.replace(router.asPath, undefined, { scroll: false });
    }, 4000);
    return () => clearTimeout(timer);
  }, [p.state, checks, router]);

  const details = (
    <div className="bg-white border border-sand-100 rounded-2xl p-6 text-left mb-8">
      <h2 className="text-lg font-semibold text-ocean-700 mb-4">Reservation details</h2>
      <div className="space-y-3 text-sm">
        {p.reservationCode && (
          <div className="flex justify-between">
            <span className="text-sand-500">Confirmation code</span>
            <span className="font-semibold text-ocean-700 tracking-wide">{p.reservationCode}</span>
          </div>
        )}
        <div className="flex justify-between gap-4">
          <span className="text-sand-500">Property</span>
          <span className="font-medium text-ocean-700 text-right">{p.propertyName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-sand-500">Check-in</span>
          <span className="font-medium">{formatLong(p.checkIn)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-sand-500">Check-out</span>
          <span className="font-medium">{formatLong(p.checkOut)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-sand-500">Guests</span>
          <span className="font-medium">{p.guests}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-sand-500">Nights</span>
          <span className="font-medium">{p.nights}</span>
        </div>
        <div className="flex justify-between border-t border-sand-100 pt-3">
          <span className="font-semibold text-ocean-500">{p.state === "confirmed" ? "Total paid" : "Total"}</span>
          <span className="font-semibold text-ocean-500">${p.total}</span>
        </div>
      </div>
    </div>
  );

  if (p.state === "failed") {
    return (
      <Layout title="Booking not completed" description="Your booking could not be completed.">
        <div className="max-w-2xl mx-auto px-5 sm:px-8 lg:px-10 py-20 text-center">
          <h1 className="text-3xl md:text-4xl font-serif text-ocean-500 mb-3">Sorry, those dates were just taken</h1>
          <p className="text-sand-500 mb-8">
            We couldn&apos;t confirm this stay, so <strong>your card was not charged</strong>. The hold on your card has been released
            (your bank may take a few days to remove it). Our team will reach out to help you find another unit or dates.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link href={`/properties/${p.propertyId}`} className="bg-ocean-500 text-white px-8 py-3.5 rounded-full font-semibold hover:bg-ocean-600 transition-all">
              Pick other dates
            </Link>
            <a href="tel:+15108227060" className="border-2 border-sand-300 text-ocean-500 px-8 py-3.5 rounded-full font-semibold hover:border-ocean-500 transition-all">
              Call or text (510) 822-7060
            </a>
          </div>
        </div>
      </Layout>
    );
  }

  if (p.state === "pending") {
    const gaveUp = checks >= MAX_STATUS_CHECKS;
    return (
      <Layout title="Confirming your booking" description="Confirming your booking.">
        <div className="max-w-2xl mx-auto px-5 sm:px-8 lg:px-10 py-20 text-center">
          {!gaveUp && (
            <div className="w-12 h-12 border-4 border-ocean-100 border-t-ocean-500 rounded-full animate-spin mx-auto mb-6" aria-hidden="true" />
          )}
          <h1 className="text-3xl md:text-4xl font-serif text-ocean-500 mb-3">
            {gaveUp ? "We're still confirming your booking" : "Confirming your booking…"}
          </h1>
          <p className="text-sand-500 mb-8">
            {gaveUp
              ? `This is taking longer than usual. Your card is on hold and is only charged once the booking is confirmed. We'll email ${p.guestEmail || "you"} as soon as it's done, or call or text (510) 822-7060.`
              : "This usually takes less than a minute. Please keep this page open."}
          </p>
          {details}
        </div>
      </Layout>
    );
  }

  return (
    <Layout title="Booking Confirmed" description="Your reservation has been confirmed.">
      <div className="max-w-2xl mx-auto px-5 sm:px-8 lg:px-10 py-20 text-center">
        <div className="w-16 h-16 bg-evergreen-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckIcon className="w-8 h-8 text-evergreen-500" />
        </div>
        <h1 className="text-3xl md:text-4xl font-serif text-ocean-500 mb-3">You&apos;re booked{p.firstName ? `, ${p.firstName}` : ""}!</h1>
        <p className="text-sand-500 mb-8">Thank you for booking with {SITE.name}. Your receipt is on its way to {p.guestEmail || "your email"}.</p>
        {details}
        <div className="bg-sand-50 rounded-2xl p-6 text-left mb-8">
          <h3 className="font-semibold text-ocean-700 mb-2">What happens next?</h3>
          <ul className="space-y-2 text-sm text-sand-600">
            <li className="flex items-start gap-2"><CheckIcon />We&apos;re checking your ID, selfie and card photo now. We&apos;ll contact you if we need anything else.</li>
            <li className="flex items-start gap-2"><CheckIcon />Check-in instructions and your door code are sent before arrival.</li>
            <li className="flex items-start gap-2"><CheckIcon />Questions? Call or text (510) 822-7060 anytime.</li>
          </ul>
        </div>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link href="/properties" className="bg-ocean-500 text-white px-8 py-3.5 rounded-full font-semibold hover:bg-ocean-600 transition-all">
            Browse more properties
          </Link>
          <a href="tel:+15108227060" className="border-2 border-sand-300 text-ocean-500 px-8 py-3.5 rounded-full font-semibold hover:border-ocean-500 transition-all">
            Call or text us
          </a>
        </div>
      </div>
    </Layout>
  );
}

function LegacyBookingSuccess({ propertyName, checkIn, checkOut, guests, nights, total, guestName, guestEmail, sessionId }: Props) {
  const checkInFormatted = new Date(checkIn + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const checkOutFormatted = new Date(checkOut + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

  const [idUploading, setIdUploading] = useState(false);
  const [idUploaded, setIdUploaded] = useState(false);
  const [idError, setIdError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const handleIdUpload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return;

    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) {
      setIdError("Please upload a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setIdError("Photo must be under 10 MB.");
      return;
    }

    setIdUploading(true);
    setIdError("");

    try {
      // Convert file to base64 data URL
      const reader = new FileReader();
      const photoDataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const res = await fetch("/api/id-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photo: photoDataUrl,
          guestName,
          guestEmail,
          propertyName,
          stripeSessionId: sessionId,
        }),
      });
      if (res.ok) {
        setIdUploaded(true);
      } else {
        const data = await res.json();
        setIdError(data.error || "Upload failed. Please try again.");
      }
    } catch {
      setIdError("Connection error. Please try again.");
    }
    setIdUploading(false);
  };

  return (
    <Layout title="Booking Confirmed" description="Your reservation has been confirmed.">
      <div className="max-w-2xl mx-auto px-5 sm:px-8 lg:px-10 py-20 text-center">
        <div className="w-16 h-16 bg-evergreen-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <svg className="w-8 h-8 text-evergreen-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>

        <h1 className="text-3xl md:text-4xl font-serif text-ocean-500 mb-3">Booking Confirmed!</h1>
        <p className="text-sand-500 mb-8">Thank you for booking with Evergreen Cottages. We&apos;ll send your check-in details before arrival.</p>

        <div className="bg-white border border-sand-100 rounded-2xl p-6 text-left mb-8">
          <h2 className="text-lg font-semibold text-ocean-700 mb-4">Reservation Details</h2>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-sand-500">Property</span>
              <span className="font-medium text-ocean-700">{propertyName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sand-500">Check-in</span>
              <span className="font-medium">{checkInFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sand-500">Check-out</span>
              <span className="font-medium">{checkOutFormatted}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sand-500">Guests</span>
              <span className="font-medium">{guests}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sand-500">Duration</span>
              <span className="font-medium">{nights} night{Number(nights) > 1 ? "s" : ""}</span>
            </div>
            <div className="flex justify-between border-t border-sand-100 pt-3">
              <span className="font-semibold text-ocean-500">Total Paid</span>
              <span className="font-semibold text-ocean-500">${total}</span>
            </div>
          </div>
        </div>

        <div className="bg-sand-50 rounded-2xl p-6 text-left mb-8">
          <h3 className="font-semibold text-ocean-700 mb-2">What happens next?</h3>
          <ul className="space-y-2 text-sm text-sand-600">
            <li className="flex items-start gap-2">
              <svg className="w-4 h-4 text-evergreen-500 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              You&apos;ll receive a confirmation email shortly
            </li>
            <li className="flex items-start gap-2">
              <svg className="w-4 h-4 text-evergreen-500 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Your door code will be sent the day before check-in
            </li>
            <li className="flex items-start gap-2">
              <svg className="w-4 h-4 text-evergreen-500 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              Text us anytime at (510) 822-7060 with questions
            </li>
          </ul>
        </div>

        {/* ID Upload */}
        <div className="bg-white border border-sand-100 rounded-2xl p-6 text-left mb-8">
          <h3 className="font-semibold text-ocean-700 mb-2">Photo ID Verification</h3>
          <p className="text-sm text-sand-500 mb-4">
            For the safety and security of our guests and properties, we require a photo of a valid government-issued ID (driver&apos;s license or passport) for all direct bookings. Your door code and check-in details will be sent once your ID is verified.
          </p>

          {idUploaded ? (
            <div className="flex items-center gap-2 text-evergreen-600 text-sm font-medium">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              ID uploaded successfully. We&apos;ll verify it shortly.
            </div>
          ) : (
            <div className="space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="w-full text-sm text-sand-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-ocean-50 file:text-ocean-600 hover:file:bg-ocean-100"
              />
              {idError && <p className="text-sm text-red-500">{idError}</p>}
              <button
                onClick={handleIdUpload}
                disabled={idUploading}
                className="bg-ocean-500 text-white px-6 py-2.5 rounded-lg font-semibold text-sm hover:bg-ocean-600 transition disabled:opacity-50"
              >
                {idUploading ? "Uploading..." : "Upload ID"}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link href="/properties" className="bg-ocean-500 text-white px-8 py-3.5 rounded-full font-semibold hover:bg-ocean-600 transition-all">
            Browse More Properties
          </Link>
          <a href="tel:+15108227060" className="border-2 border-sand-300 text-ocean-500 px-8 py-3.5 rounded-full font-semibold hover:border-ocean-500 transition-all">
            Call or Text Us
          </a>
        </div>
      </div>
    </Layout>
  );
}

export const getServerSideProps: GetServerSideProps = async ({ query }) => {
  const sessionId = query.session_id as string;
  if (!sessionId || !/^cs_(live|test)_[A-Za-z0-9]{10,}$/.test(sessionId)) {
    return { redirect: { destination: "/properties", permanent: false } };
  }

  try {
    // The success URL says which Stripe account made the session (acct=);
    // retrieveCheckoutSession falls back to the other account if needed.
    const hint = isStripeAccountId(query.acct) ? query.acct : SITE.stripeAccount;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { session: found, account } = await retrieveCheckoutSession(sessionId, hint);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const session: any = found;
    if (session.metadata?.type === "direct_booking") {
      return { props: await directBookingProps(session, account) };
    }
    if (session.payment_status !== "paid") {
      return { redirect: { destination: `/properties/${session.metadata?.propertyId || ""}`, permanent: false } };
    }
    const meta = session.metadata || {};

    const customer = session.customer_details || {};
    const guestFullName = customer.name || "Guest";

    return {
      props: {
        propertyName: meta.propertyName || "Evergreen Cottages",
        checkIn: meta.checkIn || "",
        checkOut: meta.checkOut || "",
        guests: meta.guests || "1",
        nights: meta.nights || "1",
        total: String(((session.amount_total || 0) / 100).toFixed(2)),
        guestName: guestFullName,
        guestEmail: customer.email || "",
        sessionId: sessionId,
      },
    };
  } catch {
    return { redirect: { destination: "/properties", permanent: false } };
  }
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function directBookingProps(session: any, account: Parameters<typeof getStripe>[0]): Promise<DirectProps> {
  const meta = session.metadata || {};
  let state: DirectProps["state"] = "pending";
  let reservationCode = "";
  let amount: number = session.amount_total || 0;
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (session.status === "complete" && paymentIntentId) {
    try {
      let pi = await getStripe(account).paymentIntents.retrieve(paymentIntentId);
      if (pi.status === "requires_capture" && !(pi.metadata && pi.metadata.bookingStatus)) {
        // Backstop for the webhook: finish the booking here if nothing has yet
        // (no-op when the webhook is already on it).
        await fulfillDirectBooking(session, account).catch((err) =>
          console.error("SUCCESS_PAGE_FULFILL_FAILED:", err instanceof Error ? err.message : err)
        );
        pi = await getStripe(account).paymentIntents.retrieve(paymentIntentId);
      }
      amount = pi.amount || amount;
      if (pi.status === "succeeded") state = "confirmed";
      else if (pi.status === "canceled") state = "failed";
      reservationCode = (pi.metadata && pi.metadata.reservationCode) || "";
    } catch {
      state = "pending";
    }
  }
  const guests = (Number(meta.adults) || 1) + (Number(meta.children) || 0);
  return {
    kind: "direct",
    state,
    propertyName: meta.propertyName || SITE.name,
    propertyId: meta.propertyId || "",
    checkIn: meta.checkIn || "",
    checkOut: meta.checkOut || "",
    nights: meta.nights || "",
    guests: `${guests}${Number(meta.pets) ? ` + ${meta.pets} pet${Number(meta.pets) === 1 ? "" : "s"}` : ""}`,
    total: ((amount || 0) / 100).toFixed(2),
    firstName: meta.firstName || "",
    guestEmail: session.customer_details?.email || session.customer_email || "",
    reservationCode,
  };
}
