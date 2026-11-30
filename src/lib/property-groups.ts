/**
 * Property groups: how units are grouped on the All units page, which site
 * each group belongs to, and which Stripe account its payments go to.
 *
 * HIDING A GROUP (no code change): set the website_content row
 * `property_groups` to {"hidden_groups": ["foothill-rooms"]}, or set the
 * HIDDEN_PROPERTY_GROUPS env var on the service (comma-separated group ids).
 * Hidden groups disappear from both sites' lists, search and sitemaps, and
 * their unit pages return 404. One unit can still be hidden on its own with
 * website_property_overrides.visible_on_website = false.
 */
import type { SiteId } from "./site";
import type { StripeAccountId } from "./stripe-accounts";

export type PropertyGroupId =
  | "pensacola"
  | "foothill-rooms"
  | "bay-area"
  | "fresno"
  | "st-louis"
  | "baltimore"
  | "dallas"
  | "other";

export type PropertyGroup = {
  id: PropertyGroupId;
  label: string;
  /** Site whose unit pages show this group. */
  site: SiteId;
  stripeAccount: StripeAccountId;
};

export const PROPERTY_GROUPS: PropertyGroup[] = [
  { id: "pensacola", label: "Pensacola, FL — Evergreen Cottages", site: "evergreen", stripeAccount: "pensacola" },
  { id: "bay-area", label: "Oakland, Berkeley & Richmond, CA", site: "precision", stripeAccount: "precision" },
  { id: "foothill-rooms", label: "Oakland rooms (Foothill)", site: "precision", stripeAccount: "precision" },
  { id: "fresno", label: "Fresno, CA", site: "precision", stripeAccount: "precision" },
  { id: "st-louis", label: "St. Louis, MO", site: "precision", stripeAccount: "precision" },
  { id: "baltimore", label: "Baltimore area, MD", site: "precision", stripeAccount: "precision" },
  { id: "dallas", label: "Dallas, TX", site: "precision", stripeAccount: "precision" },
  { id: "other", label: "More stays", site: "precision", stripeAccount: "precision" },
];

const GROUP_BY_ID = new Map(PROPERTY_GROUPS.map((g) => [g.id, g]));

export function getGroup(id: PropertyGroupId): PropertyGroup {
  return GROUP_BY_ID.get(id) ?? GROUP_BY_ID.get("other")!;
}

export function isGroupId(value: string): value is PropertyGroupId {
  return GROUP_BY_ID.has(value as PropertyGroupId);
}

const CITY_GROUPS: Record<string, PropertyGroupId> = {
  pensacola: "pensacola",
  oakland: "bay-area",
  berkeley: "bay-area",
  richmond: "bay-area",
  "el cerrito": "bay-area",
  emeryville: "bay-area",
  alameda: "bay-area",
  fresno: "fresno",
  clovis: "fresno",
  "st. louis": "st-louis",
  "st louis": "st-louis",
  "saint louis": "st-louis",
  dundalk: "baltimore",
  baltimore: "baltimore",
  dallas: "dallas",
};

// Room-by-room rentals at 5400 Foothill Blvd, Oakland (rooms, bunks, beds).
const FOOTHILL_ROOM = /foothill|\broom\s*#?\s*\d|bunk|shared bedroom|private room/i;

type GroupableProperty = {
  name?: string | null;
  city?: string | null;
  state?: string | null;
  address?: string | null;
};

/** Which group a property belongs to, from its city (and name, for the Foothill rooms). */
export function groupForProperty(p: GroupableProperty): PropertyGroupId {
  const city = (p.city || "").trim().toLowerCase();
  const byCity = CITY_GROUPS[city];
  if (byCity === "pensacola") return "pensacola";
  const text = `${p.name || ""} ${p.address || ""}`;
  if (FOOTHILL_ROOM.test(text) && (byCity === "bay-area" || /foothill/i.test(text))) return "foothill-rooms";
  if (byCity) return byCity;
  // Fall back on the address when the city field is empty.
  const address = (p.address || "").toLowerCase();
  for (const [name, group] of Object.entries(CITY_GROUPS)) {
    if (address.includes(name)) return group;
  }
  if (/\bmobile\s+h(igh)?wy\b/i.test(p.address || "")) return "pensacola";
  return "other";
}

/** Parses hidden group ids from a setting value (array or comma-separated string). */
export function parseHiddenGroups(value: unknown): Set<PropertyGroupId> {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const ids = raw
    .map((v) => String(v).trim().toLowerCase())
    .filter((v): v is PropertyGroupId => isGroupId(v));
  return new Set(ids);
}
