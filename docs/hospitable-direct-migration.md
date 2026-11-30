# Moving bookings from Hostaway to Hospitable Direct

> **Superseded (Nov 29, 2026):** unit pages no longer use Hospitable Direct's widget. They use our own Stripe checkout and create manual reservations in Hospitable through its API (no Hospitable fee). See `docs/direct-booking.md`. Photos, search and "from" prices now come from Hospitable too. The inventory below is kept for history.

Linear: NOA-90. Hospitable has been the channel manager since November 2026, and the Hostaway account is closing.

## What this change does

- **Unit pages** (`/properties/[id]`) show Hospitable Direct's booking widget in place of our calendar, price box and Stripe checkout. Content, photos, reviews, SEO and URLs are unchanged.
- **Widget codes** live in one map: `src/lib/hospitable-direct.ts` (site property id → unit → Hospitable property id → widget code). The 17 Evergreen units are mapped to their Hospitable property ids. Widget codes are `null` until Noah supplies them, so each unit page shows a "Call or text to book" card.
- **Legacy flow is off.** `LEGACY_HOSTAWAY_BOOKING=true` turns the old Hostaway + Stripe booking and extension flow back on. Without it:
  - `POST /api/checkout` returns 410 with a "booking has moved" message.
  - `POST /api/extension-checkout` returns 410, and `/extend/[token]` shows a "call or text to extend" page (bad links still 404).
  - Nothing on these paths reads `HOSTAWAY_ACCOUNT_ID` / `HOSTAWAY_API_KEY`.
- **Content-Security-Policy** now allows `hospitable.com` and `*.hospitable.com` in `script-src`, `frame-src` and `connect-src`. Without it, the browser would block the widget.

## Hostaway and data-hub dependencies (inventory)

| Where | What it uses | Status after this change |
|---|---|---|
| `pages/properties/[id].tsx` | `hostaway_calendar` for availability and nightly prices | Loaded only in legacy mode |
| `pages/api/checkout.ts` | Calendar prices → Stripe Checkout | Off (410) |
| `pages/api/webhook.ts` | Creates the reservation in Hostaway (bookings + extensions); notifies the data hub | Still handles legacy sessions already in progress; no new ones are created |
| `pages/api/extension-checkout.ts` | Hostaway live availability API (`HOSTAWAY_*`), data-hub settings | Off (410) |
| `pages/extend/[token].tsx` | `reservations` + `hostaway_calendar` | Shows "call or text to extend" |
| `pages/api/search-availability.ts`, `lib/db.ts` `searchAvailability` | `hostaway_calendar` (frozen since Nov 1) | **Unchanged — gap** |
| `lib/db.ts` `getFromPriceMap` (card "from $X") | `hostaway_calendar` | **Unchanged — gap** |
| `pages/stay/[token].tsx` (My Stay) | `reservations`, `seam_access_codes` from the data hub | **Unchanged — gap** |
| `pages/api/service-checkout.ts` | Current stay lookup in `reservations` | **Unchanged — gap** (payments still work) |
| Property photos | `hostaway-platform.s3…/listing/153002-…` (Hostaway's storage) | **Unchanged — risk** |

## Gaps for Noah to decide

1. **Photos are stored in Hostaway.** Every unit photo on the site is a Hostaway S3 URL under account 153002. Copy them to our own storage (or use Hospitable's photos) before the Hostaway account closes, or the site loses its photos.
2. **Search and "from" prices** still use the Hostaway calendar copy, which stopped updating Nov 1. Options: switch `/properties` to Hospitable's search widget, or drop date filtering and show "Check availability".
3. **Direct-booking security rules** (government ID, card name matching the ID, face match, background check): the widget uses Hospitable's checkout. Check what guest verification Hospitable Direct offers and turn it on there.
4. **Pet fees, cleaning fee ($65), 5% direct discount, promo codes, occasion and guest name fields:** set fees, discounts and promo codes in Hospitable Direct; the occasion field has no equivalent.
5. **Stay extensions** (3 PM day-before offers, 5% discount, unit swap): paused. They need a Hospitable-based replacement (for example, Hospitable's extension upsell or a quote link).
6. **My Stay page and add-on services** look up reservations synced from Hostaway. New Hospitable bookings won't appear until the data hub reads Hospitable (NOA-89).
7. **Airport transfers, shop and gift cards** keep working through Stripe; they don't depend on Hostaway.
8. **Privacy policy** still names Hostaway as the property management system.

## Go-live checklist (Noah)

- [ ] Hospitable → Direct: confirm the Direct plan is active. Every property on an enabled widget counts toward Direct's monthly per-property fee.
- [ ] Direct → Overview → Self-hosted sites → Add a site. Tick the 17 Evergreen units and enter each page URL: `https://www.evergreencottagespensacola.com/properties/<id>` (ids are in `src/lib/hospitable-direct.ts`).
- [ ] Export the widget codes (choose "Any other website") and paste each into `widgetCode` in `src/lib/hospitable-direct.ts`.
- [ ] Set a payout method on each Evergreen property in Hospitable.
- [ ] Decide the gaps above, merge, deploy, then test one booking end to end on a phone.
- [ ] Before closing Hostaway: move the photos (gap 1).
