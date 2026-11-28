/**
 * Which website this deployment serves.
 *
 * One codebase and one database run two sites. Each Railway service sets
 * NEXT_PUBLIC_SITE_ID (it's read at build time, so redeploy after changing it):
 *   - "evergreen" (default): www.evergreencottagespensacola.com — the 17
 *     Pensacola units at 3801 Mobile Hwy, paid into the Pensacola Stripe account.
 *   - "precision": www.staywithprecision.com — every other Precision-managed
 *     property, plus one "All units" page that also lists the Evergreen units
 *     (those link to the Evergreen site). Paid into the Precision Stripe account.
 *
 * Property groups (and which can be hidden) live in src/lib/property-groups.ts.
 */
import type { StripeAccountId } from "./stripe-accounts";

export type SiteId = "evergreen" | "precision";

export type SiteConfig = {
  id: SiteId;
  /** Brand name shown in titles, nav and footer. */
  name: string;
  /** Canonical origin, no trailing slash. */
  origin: string;
  /** Every origin this site answers on (for CSRF checks). */
  origins: string[];
  defaultTitle: string;
  tagline: string;
  /** Footer "Location" lines. */
  locationLines: string[];
  /** Stripe account for site-level charges (shop, gift cards, promo codes). */
  stripeAccount: StripeAccountId;
  navLinks: { href: string; label: string }[];
  /** The other site, linked from the footer and the All units page. */
  sister: { id: SiteId; name: string; origin: string; blurb: string };
  /**
   * Whether the site is serving on its domain. Other deployments only link or
   * redirect to a site that is live, so Evergreen never sends guests to the
   * new domain before it works.
   */
  live: boolean;
};

const EVERGREEN_ORIGIN = "https://www.evergreencottagespensacola.com";
const PRECISION_ORIGIN = "https://www.staywithprecision.com";

function resolveSiteId(): SiteId {
  const raw = (process.env.NEXT_PUBLIC_SITE_ID || "").trim().toLowerCase();
  return raw === "precision" ? "precision" : "evergreen";
}

// Set NEXT_PUBLIC_PRECISION_SITE_LIVE=true on the Evergreen service (and
// redeploy) once www.staywithprecision.com is serving.
const PRECISION_LIVE =
  resolveSiteId() === "precision" || (process.env.NEXT_PUBLIC_PRECISION_SITE_LIVE || "").trim() === "true";

export const SITES: Record<SiteId, SiteConfig> = {
  evergreen: {
    id: "evergreen",
    name: "Evergreen Cottages",
    origin: EVERGREEN_ORIGIN,
    origins: [
      "https://evergreencottagespensacola.com",
      EVERGREEN_ORIGIN,
      "https://evergreen-cottages-production.up.railway.app",
    ],
    defaultTitle: "Evergreen Cottages — Vacation Rentals in Pensacola, FL",
    tagline: "17 vacation rentals in Pensacola, FL. Book direct and save.",
    locationLines: ["3801 Mobile Highway", "Pensacola, FL 32505"],
    stripeAccount: "pensacola",
    navLinks: [
      { href: "/properties", label: "Properties" },
      { href: "/services", label: "Services" },
      { href: "/shop", label: "Shop" },
      { href: "/about", label: "About" },
      { href: "/faq", label: "FAQ" },
      { href: "/contact", label: "Contact" },
    ],
    sister: {
      id: "precision",
      name: "Stay with Precision",
      origin: PRECISION_ORIGIN,
      blurb: "More furnished stays in the Bay Area, St. Louis, Baltimore, Dallas and Fresno.",
    },
    live: true,
  },
  precision: {
    id: "precision",
    name: "Stay with Precision",
    origin: PRECISION_ORIGIN,
    origins: ["https://staywithprecision.com", PRECISION_ORIGIN],
    defaultTitle: "Stay with Precision — Furnished Stays Managed by Precision",
    tagline: "Furnished short and mid-term stays, managed by Precision. Book direct.",
    locationLines: ["Bay Area, CA · Fresno, CA", "St. Louis, MO · Baltimore, MD", "Dallas, TX · Pensacola, FL"],
    stripeAccount: "precision",
    navLinks: [
      { href: "/properties", label: "All units" },
      { href: "/contact", label: "Contact" },
    ],
    sister: {
      id: "evergreen",
      name: "Evergreen Cottages",
      origin: EVERGREEN_ORIGIN,
      blurb: "17 cottages in Pensacola, FL, minutes from the beach.",
    },
    live: PRECISION_LIVE,
  },
};

/** The site this deployment serves. */
export const SITE: SiteConfig = SITES[resolveSiteId()];

/** Origins of every site, for CSRF checks shared across both deployments. */
export const ALL_SITE_ORIGINS: string[] = Object.values(SITES).flatMap((s) => s.origins);
