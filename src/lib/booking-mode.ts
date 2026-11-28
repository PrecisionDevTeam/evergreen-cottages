/**
 * Booking provider switch (server-side only).
 *
 * Since November 2026 Hospitable is the channel manager for every Evergreen
 * unit, so unit pages take bookings through Hospitable Direct's booking widget
 * (see src/lib/hospitable-direct.ts).
 *
 * The old flow — our own calendar + Stripe checkout + creating the reservation
 * in Hostaway from the webhook — is still in the code but is OFF unless the
 * service has LEGACY_HOSTAWAY_BOOKING=true. Hostaway no longer controls
 * availability, so turning it back on can double-book units. When it is off,
 * nothing on the booking or extension paths reads HOSTAWAY_* variables.
 */
export function isLegacyHostawayBookingEnabled(): boolean {
  return process.env.LEGACY_HOSTAWAY_BOOKING === "true";
}

export const BOOKING_MOVED_MESSAGE =
  "Online booking has moved to our new booking calendar. Please refresh the page, or call or text (510) 822-7060 to book.";

export const EXTENSIONS_PAUSED_MESSAGE =
  "Online stay extensions are paused while we move to our new booking system. Please call or text (510) 822-7060 to extend your stay.";
