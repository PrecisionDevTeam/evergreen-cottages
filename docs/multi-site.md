# Two sites, one codebase: Evergreen Cottages + Stay with Precision

Linear: project "Direct booking websites — Evergreen + Stay with Precision" (NOA-172 to NOA-177).

## What runs where

| | Evergreen Cottages | Stay with Precision |
|---|---|---|
| Domain | www.evergreencottagespensacola.com | www.staywithprecision.com (assumed — confirm) |
| Railway service | `evergreen-cottages` (existing) | new service, same repo + same Postgres (NOA-175) |
| `NEXT_PUBLIC_SITE_ID` | `evergreen` (default) | `precision` |
| Unit pages | Pensacola units (3801 Mobile Hwy) | every other Precision-managed property |
| `/properties` | Pensacola units with search and filters (unchanged) | **All units**: every visible unit from both sites, grouped by market, with group filter buttons. Evergreen units link to the Evergreen site. |
| Stripe account (site charges) | Pensacola Ventures | Precision Management Services |
| Bookings | Hospitable Direct widget | Hospitable Direct widget (second self-hosted site in Hospitable) |

`NEXT_PUBLIC_SITE_ID` is read at build time. Change it, then redeploy.

## Back end in one place

Both sites read the same database:

- `properties` and `website_property_overrides`: names, descriptions, photos, and per-unit hide (`visible_on_website = false`).
- `website_content` row `property_groups`: `{"hidden_groups": ["foothill-rooms"]}` hides whole groups on **both** sites (list, search, sitemap; unit pages return 404). The `HIDDEN_PROPERTY_GROUPS` env var (comma-separated) adds to it.
- Hospitable holds availability, prices, checkout and payouts.

## Property groups (`src/lib/property-groups.ts`)

| id | Label | Site | Stripe |
|---|---|---|---|
| `pensacola` | Pensacola, FL — Evergreen Cottages | evergreen | pensacola |
| `bay-area` | Oakland, Berkeley & Richmond, CA | precision | precision |
| `foothill-rooms` | Oakland rooms (Foothill) | precision | precision |
| `fresno` | Fresno, CA | precision | precision |
| `st-louis` | St. Louis, MO | precision | precision |
| `baltimore` | Baltimore area, MD | precision | precision |
| `dallas` | Dallas, TX | precision | precision |
| `other` | More stays | precision | precision |

A property's group comes from its city (then address). Foothill rooms are matched by name or address.

Opening a unit page on the wrong site redirects to the right site, but only once that site is live: Evergreen keeps serving non-Pensacola unit pages itself (and hides its footer link to Stay with Precision) until `NEXT_PUBLIC_PRECISION_SITE_LIVE=true` is set on the Evergreen service. On the Precision site, Evergreen-only pages (`/services`, `/shop`, `/gift-cards`, `/about`, `/faq`, `/gallery`, `/stay/*`, `/extend/*`) redirect to the Evergreen site (`next.config.js`).

## Stripe (`src/lib/stripe-accounts.ts`)

Every Stripe call goes through `getStripe(account)`:

| Charge | Account |
|---|---|
| Add-on services, shop orders | the unit's group (Pensacola units → `pensacola`); else the site's account |
| Gift cards, promo codes | the site's account |
| Legacy booking / extension checkout (off) | the unit's group |

- Keys: `STRIPE_API_KEY_PENSACOLA` / `STRIPE_WEBHOOK_SECRET_PENSACOLA` and `STRIPE_API_KEY_PRECISION` / `STRIPE_WEBHOOK_SECRET_PRECISION`. Until set, both fall back to `STRIPE_API_KEY` / `STRIPE_WEBHOOK_SECRET`, so today's site keeps working unchanged.
- The webhook (`/api/webhook`) checks the signature against each account's secret and uses the matching account. Each Stripe account needs its own webhook endpoint pointed at `/api/webhook` on its site.
- Success URLs carry `acct=` so the success page reads the session from the right account (it falls back to the other one).
- Success and cancel URLs use the site's hardcoded origin (`SITE.origin`), never `NEXT_PUBLIC_BASE_URL`.

Hospitable Direct bookings don't use these keys: Hospitable pays out to the Stripe account set on each property in Hospitable.

## Go-live checklist (Stay with Precision)

- [ ] Confirm the domain and site name (assumed: staywithprecision.com, "Stay with Precision").
- [ ] Property content for units not in the database yet (Richmond ADUs, Fresno, Dallas, 3304 California, 2213 Curtis) and photos off Hostaway S3 (NOA-176).
- [ ] Railway service with `NEXT_PUBLIC_SITE_ID=precision` and the shared `DATABASE_URL` (NOA-175).
- [ ] Hospitable Direct: second self-hosted site, widget codes into `src/lib/hospitable-direct.ts`, payouts per property (NOA-173).
- [ ] Stripe keys and webhook endpoints for both accounts (NOA-174).
- [ ] Terms and privacy text for Stay with Precision (`/terms` and `/privacy` still describe Evergreen Cottages).
- [ ] After the new domain serves: set `NEXT_PUBLIC_PRECISION_SITE_LIVE=true` on the Evergreen service and redeploy it.
