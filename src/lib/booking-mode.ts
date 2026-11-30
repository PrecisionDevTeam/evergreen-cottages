/**
 * Legacy Hostaway switch (server-side only).
 *
 * Unit bookings now use our own Stripe checkout with Hospitable as the source
 * of truth (src/lib/direct-booking.ts). What's left of the old Hostaway flow
 * is the stay-extension checkout, which books into Hostaway and stays OFF
 * unless the service has LEGACY_HOSTAWAY_BOOKING=true. Hostaway no longer
 * controls availability, so turning it on can double-book units.
 */
export function isLegacyHostawayBookingEnabled(): boolean {
  return process.env.LEGACY_HOSTAWAY_BOOKING === "true";
}

export const EXTENSIONS_PAUSED_MESSAGE =
  "Online stay extensions are paused while we move to our new booking system. Please call or text (510) 822-7060 to extend your stay.";
