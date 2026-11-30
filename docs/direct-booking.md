# Direct booking: own Stripe checkout + Hospitable manual reservations

Since Nov 2026 unit pages book through **our own Stripe checkout**, and each paid booking is created in **Hospitable as a manual reservation** through the Hospitable Public API. Hospitable Direct (its widget and checkout) is not used, so there is no Hospitable booking fee. The only cost is Stripe's card fee.

Code: `src/lib/direct-booking.ts` (rules, pricing), `src/lib/direct-booking-fulfillment.ts` (reservation + capture), `src/lib/hospitable.ts` (API client), `src/lib/hospitable-properties.ts` (unit map), `src/components/DirectBookingCard.tsx` (UI).

## Flow

1. **Unit page** (`/properties/[id]`) loads the unit's live Hospitable calendar (about 13 months).
2. **Quote** (`POST /api/quote`): checks the stay against the calendar and our rules, then prices it with Hospitable's quote for that property. Hospitable Direct's guest **"Service fee" is dropped**. Cleaning fee, pet fee, other fees and taxes stay exactly as Hospitable computes them.
3. **Guest details + photos** (`POST /api/id-upload`, three times): government ID, selfie, payment card (number covered, name showing). Photos go to the data hub (`/id-verification/upload`, stored on its volume, posted to Discord). Each upload returns a signed receipt.
4. **Checkout** (`POST /api/checkout`): re-quotes against a fresh calendar, checks all three receipts, and opens a Stripe Checkout Session in the unit's account (Pensacola Ventures for Evergreen, Precision for the rest). The card is **authorized only** (`capture_method: manual`).
5. **Webhook** (`checkout.session.completed` → `POST /api/webhook`): creates the manual reservation in Hospitable (financials, guest, notes), then **captures** the card.
   - Hospitable refuses the dates (taken since checkout opened) → the hold is **released** (guest not charged), the success page says so, and staff get an alert to call the guest.
   - Hospitable unreachable or the token is wrong → the card stays on hold, staff get one alert, and Stripe retries the webhook (for up to 3 days; the hold lasts 7).
   - The success page also runs the same step if the booking still shows "confirming", in case the webhook is slow or missing.
6. **Success page** (`/booking/success`) shows confirming / confirmed (with the code) / not completed.

Reservations are created with code `EGC…` (Evergreen) or `SWP…` (Stay with Precision), derived from the Stripe session id, and the session id is in the notes. A retried webhook finds the reservation instead of booking twice.

## House rules enforced on top of Hospitable

| Rule | Where |
|---|---|
| Minimum **2 nights**, never 1 (`DIRECT_MIN_NIGHTS`, can't go below 2); a longer Hospitable minimum for the check-in day wins | `quoteDirectStay` |
| Up to `DIRECT_MAX_NIGHTS` nights online (default 30); longer → call or text | `quoteDirectStay` |
| Up to 12 months ahead | `quoteDirectStay` |
| Guest count ≤ unit capacity; no pets where the unit doesn't allow them | `quoteDirectStay` |
| ID + selfie + card photo required before payment (message in ALL CAPS) | `/api/checkout`, `DirectBookingCard` |
| **Firm** cancellation: full refund 30+ days out, 50% 7–30 days, none within 7 days | unit page, checkout, `/terms`, `/faq` |

Refunds for cancellations are done by hand in Stripe (and the reservation cancelled in Hospitable, with financials zeroed per Hospitable's help article).

## Calendar convention (Hospitable)

A Hospitable calendar date is the night that **starts** that day. A stay `checkIn → checkOut` uses the nights `checkIn … checkOut − 1`. A guest can check out on a date that is someone else's check-in. This is the opposite of the frozen Hostaway calendar (`hostaway_calendar`, keyed by checkout date), which is now only a fallback for units Hospitable can't serve.

## Pricing

- Source: Hospitable quote (`POST /properties/{uuid}/quote`), so fees and taxes follow what's set in Hospitable for each property.
- Evergreen taxes (Hospitable, Nov 2026): state sales tax 6%, county sales tax 1.5%, county lodging tax 5% = **12.5% of nightly + cleaning + pet fee**. Taxes are recorded on the reservation as pass-through taxes; **the business files and pays them** (no platform remits them on direct bookings).
- Fallback: if the quote endpoint can't be reached, Evergreen units are priced from the calendar with the same $65 cleaning, $50 pet fee and 12.5% tax. Other units show "try again / call".
- `DIRECT_DISCOUNT_PERCENT` (default 0) takes a % off nightly rates for direct bookings; taxes scale down with it.
- Checked against two live quotes for Unit 1 (Dec 7–9, 2026): $230.63, and $286.88 with a pet (Hospitable's own total minus its service fee).

## Setup

1. **Hospitable token:** my.hospitable.com → Apps → API access → Access tokens → + Add new, permissions Read + Write. Put it in Railway as `HOSPITABLE_API_TOKEN` on each site service. Until it's set, unit pages show the call-or-text card, prices come from the old Hostaway data, and photos fall back to each unit's Hospitable cover photo.
2. **Stripe webhook:** each Stripe account needs an endpoint at `https://<site>/api/webhook` sending `checkout.session.completed`, with its signing secret in `STRIPE_WEBHOOK_SECRET[_PENSACOLA|_PRECISION]` (see `src/lib/stripe-accounts.ts`).
3. **Hospitable messaging:** manual reservations get guest emails from messaging rules whose platform scope includes **Manual**. Check the check-in instructions / door code rules include it.
4. **Unit map:** `src/lib/hospitable-properties.ts` maps the 17 Evergreen units. Add Stay with Precision units there or in `HOSPITABLE_PROPERTY_MAP` (JSON `{"<site id>": "<Hospitable UUID>"}`) only when the match is certain: bookings land on that UUID.

## Env vars

| Var | Default | Use |
|---|---|---|
| `HOSPITABLE_API_TOKEN` | — | Required for online booking, live prices and full photo galleries |
| `HOSPITABLE_PROPERTY_MAP` | — | Extra site id → Hospitable UUID mappings (JSON) |
| `DIRECT_MIN_NIGHTS` | 2 | Minimum nights (never below 2) |
| `DIRECT_MAX_NIGHTS` | 30 | Longest stay bookable online |
| `DIRECT_DISCOUNT_PERCENT` | 0 | % off nightly rates for direct bookings |
| `ID_UPLOAD_SECRET` | `WEBHOOK_SECRET` | Signs ID photo receipts |

## Not done yet

- Automatic face match, card-name check and IDI background check: photos are collected and posted for staff review only.
- Stay with Precision units outside the DB (Hospitable-only units) can't have a page yet; the catalog still comes from the Hostaway-synced `properties` table.
- Extensions, My Stay and services still read data-hub reservations (Hostaway).
- Data-hub alert texts for `direct-booking-failed` / `direct-booking-attention` fall into its generic "SERVICE PAID" template (the subject line says what happened).
