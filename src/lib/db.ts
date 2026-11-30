import { PrismaClient } from "@prisma/client";
import { getGroup, groupForProperty, parseHiddenGroups, PropertyGroupId } from "./property-groups";
import type { SiteId } from "./site";
import { addDays, daysBetween, getCalendar as getHospitableCalendar, isHospitableConfigured } from "./hospitable";
import { getHospitableUnit } from "./hospitable-properties";
import { photosForProperty } from "./property-photos";
import { DIRECT_MIN_NIGHTS } from "./direct-booking";

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma = globalForPrisma.prisma || new PrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export async function getTotalGuestCounts(): Promise<Record<number, number>> {
  const counts = await prisma.reservation.groupBy({
    by: ["property_id"],
    where: {
      status: { in: ["confirmed", "checked_in", "checked_out"] },
      property_id: { not: null },
    },
    _count: { id: true },
  });
  const map: Record<number, number> = {};
  for (const row of counts) {
    if (row.property_id) map[row.property_id] = row._count.id;
  }
  return map;
}

export async function getLastBookedMap(): Promise<Record<number, string>> {
  const results = await prisma.$queryRaw<{ property_id: number; last_booked: Date }[]>`
    SELECT property_id, MAX(created_at) as last_booked
    FROM reservations
    WHERE status IN ('confirmed', 'checked_in', 'checked_out')
    AND property_id IS NOT NULL
    AND created_at >= NOW() - INTERVAL '30 days'
    GROUP BY property_id
  `;

  const map: Record<number, string> = {};
  for (const row of results) {
    if (row.property_id && row.last_booked) {
      const diffMs = Date.now() - new Date(row.last_booked).getTime();
      const diffHours = Math.floor(diffMs / 3600000);
      if (diffHours < 1) map[row.property_id] = "just now";
      else if (diffHours < 24) map[row.property_id] = `${diffHours}h ago`;
      else map[row.property_id] = `${Math.floor(diffHours / 24)}d ago`;
    }
  }
  return map;
}

export async function getAvailableNightsThisMonth(): Promise<Record<string, number>> {
  const now = new Date();
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  const days = await prisma.calendarDay.groupBy({
    by: ["hostaway_listing_id"],
    where: {
      date: { gte: now, lte: monthEnd },
      is_available: 1,
    },
    _count: { id: true },
  });

  const map: Record<string, number> = {};
  for (const row of days) {
    if (row.hostaway_listing_id) {
      map[row.hostaway_listing_id] = row._count.id;
    }
  }
  return map;
}

export async function getRecentBookingCounts(): Promise<Record<number, number>> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

  const counts = await prisma.reservation.groupBy({
    by: ["property_id"],
    where: {
      check_in: { gte: monthStart, lte: monthEnd },
      status: { in: ["confirmed", "checked_in", "checked_out"] },
      property_id: { not: null },
      property: { city: "Pensacola" },
    },
    _count: { id: true },
  });

  const map: Record<number, number> = {};
  for (const row of counts) {
    if (row.property_id) {
      map[row.property_id] = row._count.id;
    }
  }
  return map;
}

export async function getProperties(city?: string) {
  const where = city ? { city } : {};
  const properties = await prisma.property.findMany({
    where,
    orderBy: { name: "asc" },
  });
  return properties.map((p) => ({
    ...p,
    images: (() => { try { return p.listing_images ? JSON.parse(p.listing_images) : []; } catch { return []; } })(),
    amenityList: p.amenities ? p.amenities.split(", ").filter(Boolean) : [],
  }));
}

export async function getProperty(id: number) {
  const property = await prisma.property.findUnique({
    where: { id },
    include: {
      knowledge: true,
    },
  });
  if (!property) return null;
  return {
    ...property,
    images: (() => { try { return property.listing_images ? JSON.parse(property.listing_images) : []; } catch { return []; } })(),
    amenityList: property.amenities
      ? property.amenities.split(", ").filter(Boolean)
      : [],
    knowledgeMap: Object.fromEntries(
      property.knowledge.map((k) => [k.field_name, k.field_value])
    ),
  };
}

export async function getCalendar(hostawayListingId: string | null, days: number = 60) {
  if (!hostawayListingId) return [];

  const today = new Date();
  const end = new Date();
  end.setDate(end.getDate() + days);

  return prisma.calendarDay.findMany({
    where: {
      hostaway_listing_id: hostawayListingId,
      date: { gte: today, lte: end },
    },
    orderBy: { date: "asc" },
  });
}

const HOST_REVIEW_PHRASES = [
  "was a great guest", "respectful of the space", "recommend them to other hosts",
  "followed all house rules", "happy to host them again", "left the space clean",
  "left everything in excellent", "{{",
];

// Multi-word phrases use substring match; single words use word-boundary regex
// to avoid false positives like "smelled like fresh flowers"
const NEGATIVE_PHRASES_EXACT = [
  "not clean", "wasn't clean", "halfway cleaned", "wasn't cleaned",
  "issues with the cleanliness", "issues with cleanliness",
  "noise disturbance", "noise from outside",
  "didn't feel safe", "wouldn't recommend", "would not recommend",
  "don't recommend", "do not recommend", "not worth", "waste of money",
  "rip off", "nothing special", "super cheap", "not what we expected",
  "no response", "didn't work", "doesn't work", "not working", "out of order",
  "couldn't sleep", "bed bugs", "never again", "never staying",
  "never coming back", "never return", "not a fan", "wasn't a fan",
  "plumbing issue", "only downfall",
];

const NEGATIVE_WORDS_BOUNDARY = [
  "ants", "bugs", "cockroach", "roach", "mice", "mouse", "rat",
  "dirty", "filthy", "disgusting", "gross", "mold", "mildew",
  "unsafe", "sketchy", "dangerous", "scary", "ripoff", "scam",
  "inconsiderate", "rude", "unprofessional", "unresponsive",
  "broken", "stink", "stunk", "odor", "noisy", "noise", "bedbug",
  "worst", "terrible", "horrible", "awful", "nightmare",
  "disappointed", "disappointing", "uncomfortable",
];

const negativeWordPatterns = NEGATIVE_WORDS_BOUNDARY.map(
  (w) => new RegExp(`\\b${w}\\b`, "i")
);

function isGuestReview(r: { review_content: string | null }): boolean {
  const content = (r.review_content || "").toLowerCase();
  if (!content || content.length < 5) return false;
  if (HOST_REVIEW_PHRASES.some((phrase) => content.includes(phrase))) return false;
  if (NEGATIVE_PHRASES_EXACT.some((phrase) => content.includes(phrase))) return false;
  if (negativeWordPatterns.some((pattern) => pattern.test(content))) return false;
  return true;
}

export async function getReviews(limit: number = 10) {
  const reviews = await prisma.review.findMany({
    where: {
      rating: { gte: 4 },
      review_content: { not: null },
      reviewer_name: { not: null },
    },
    orderBy: { submitted_at: "desc" },
    take: limit * 3,
  });

  return reviews.filter(isGuestReview).slice(0, limit);
}

export async function getPropertyReviews(hostawayListingId: string | null, limit: number = 10) {
  if (!hostawayListingId) return [];

  const reviews = await prisma.review.findMany({
    where: {
      hostaway_listing_id: hostawayListingId,
      rating: { gte: 4 },
      review_content: { not: null },
      reviewer_name: { not: null },
    },
    orderBy: { submitted_at: "desc" },
    take: limit * 3,
  });

  return reviews.filter(isGuestReview).slice(0, limit);
}

export async function getStayByToken(token: string) {
  const stayToken = await prisma.stayToken.findUnique({
    where: { token },
  });
  if (!stayToken) return null;

  // Check expiry
  if (stayToken.expires_at && stayToken.expires_at < new Date()) return null;

  const reservation = await prisma.reservation.findUnique({
    where: { id: stayToken.reservation_id },
    include: {
      property: { include: { knowledge: true } },
      guest: true,
    },
  });
  if (!reservation) return null;

  const knowledgeMap = Object.fromEntries(
    (reservation.property?.knowledge || []).map((k) => [
      k.field_name,
      k.field_value,
    ])
  );

  // Get door code if exists
  let doorCode = null;
  try {
    const result = await prisma.$queryRaw<{ code: string }[]>`
      SELECT code FROM seam_access_codes
      WHERE reservation_id = ${stayToken.reservation_id}
        AND status = 'active'
      LIMIT 1
    `;
    doorCode = typeof result[0]?.code === "string" ? result[0].code : null;
  } catch (err) {
    // seam_access_codes query failed — door code unavailable
  }

  return {
    reservation,
    property: reservation.property,
    guest: reservation.guest,
    knowledgeMap,
    doorCode,
  };
}

// ── Website content (admin-editable) ────────────────────────────────────

type WebsiteContentKey = "homepage_hero" | "homepage_featured" | "homepage_stats" | "services" | "faq" | "property_groups";

export async function getWebsiteContent(key: WebsiteContentKey) {
  const row = await prisma.websiteContent.findUnique({
    where: { content_key: key },
  });
  return row?.content_value ?? null;
}

// ── "From" price shown on cards ─────────────────────────────────────────
// Hostaway controls nightly rates, so the card price comes from the synced
// Hostaway calendar instead of the static base_price. Uses the lowest
// bookable nightly rate in the next `days` days; if every night is blocked,
// the lowest priced night; if the calendar has nothing, null.
export async function getFromPriceMap(
  listingIds: string[],
  days: number = 30
): Promise<Record<string, number>> {
  if (listingIds.length === 0) return {};

  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + days);

  const rows = await prisma.calendarDay.findMany({
    where: {
      hostaway_listing_id: { in: listingIds },
      date: { gte: start, lt: end },
      price: { gt: 0 },
    },
    select: { hostaway_listing_id: true, is_available: true, price: true },
  });

  const bookable: Record<string, number> = {};
  const anyPriced: Record<string, number> = {};
  for (const r of rows) {
    const id = r.hostaway_listing_id;
    const price = r.price;
    if (!id || !price) continue;
    if (anyPriced[id] === undefined || price < anyPriced[id]) anyPriced[id] = price;
    if (r.is_available === 1 && (bookable[id] === undefined || price < bookable[id])) {
      bookable[id] = price;
    }
  }

  const map: Record<string, number> = {};
  for (const id of Object.keys(anyPriced)) map[id] = bookable[id] ?? anyPriced[id];
  return map;
}

// Hospitable "from" price: lowest bookable nightly rate in the next 30 days
// (else the lowest priced night). undefined when the unit isn't mapped, the
// token isn't set, or Hospitable can't be reached — callers fall back to the
// frozen Hostaway calendar above.
async function getHospitableFromPrice(sitePropertyId: number): Promise<number | undefined> {
  const unit = getHospitableUnit(sitePropertyId);
  if (!unit || !isHospitableConfigured()) return undefined;
  try {
    const start = new Date().toISOString().slice(0, 10);
    const nights = await getHospitableCalendar(unit.hospitablePropertyId, start, addDays(start, 30), { timeoutMs: 4000 });
    const priced = nights.filter((n) => n.priceCents !== null);
    const bookable = priced.filter((n) => n.available);
    const pool = bookable.length > 0 ? bookable : priced;
    if (pool.length === 0) return undefined;
    return Math.round(Math.min(...pool.map((n) => n.priceCents as number)) / 100);
  } catch (err) {
    console.warn("HOSPITABLE_FROM_PRICE_FAILED:", unit.label, err instanceof Error ? err.message : err);
    return undefined;
  }
}

// A manual website price wins only when it's a real number (> 0). A 0 used to
// slip through `??` and show the $65 fallback on the card.
function resolveDisplayPrice(
  override: number | null | undefined,
  calendarFrom: number | undefined,
  base: number | null
): number | null {
  if (override && override > 0) return override;
  return calendarFrom ?? base;
}

export async function getPropertiesWithOverrides(city?: string) {
  const where: Record<string, unknown> = {};
  if (city) where.city = city;

  const properties = await prisma.property.findMany({
    where,
    include: { websiteOverride: true },
    orderBy: { name: "asc" },
  });

  const fromPrices = await getFromPriceMap(
    properties
      .map((p) => p.hostaway_property_id)
      .filter((id): id is string => Boolean(id))
  );

  const visible = properties.filter((p) => {
    // Filter out hidden properties
    const override = p.websiteOverride;
    if (override && override.visible_on_website === false) return false;
    return true;
  });
  const hospitableFrom = await Promise.all(visible.map((p) => getHospitableFromPrice(p.id)));

  const mapped = visible
    .map((p, index) => {
      const o = p.websiteOverride;
      const price = resolveDisplayPrice(
        o?.website_base_price,
        hospitableFrom[index] ?? (p.hostaway_property_id ? fromPrices[p.hostaway_property_id] : undefined),
        p.base_price
      );
      return {
        ...p,
        // Override name/description for website display; price follows Hostaway
        name: o?.website_name || p.name,
        displayName: o?.website_name || p.name,
        description: o?.website_description || p.description,
        displayDescription: o?.website_description || p.description,
        base_price: price,
        displayPrice: price,
        tags: o?.tags ?? [],
        images: (() => {
          const src = o?.website_images || p.listing_images;
          if (!src) return [];
          if (Array.isArray(src)) return src;
          try { return JSON.parse(src as string); } catch { return []; }
        })(),
        amenityList: p.amenities ? p.amenities.split(", ").filter(Boolean) : [],
      };
    });

  // Photos: Hostaway's S3 links are dead; mapped units use Hospitable's photos.
  const photos = await Promise.all(mapped.map((p) => photosForProperty(p.id, p.images as string[])));
  return mapped.map((p, index) => ({ ...p, images: photos[index] }));
}

// ── Property groups (both sites) ────────────────────────────────────────
// Hidden groups come from the website_content row `property_groups`
// ({"hidden_groups": [...]}) plus the HIDDEN_PROPERTY_GROUPS env var.

export async function getHiddenGroups(): Promise<Set<PropertyGroupId>> {
  const hidden = parseHiddenGroups(process.env.HIDDEN_PROPERTY_GROUPS || "");
  try {
    const setting = await getWebsiteContent("property_groups");
    const fromDb = setting && typeof setting === "object" && !Array.isArray(setting)
      ? (setting as Record<string, unknown>).hidden_groups
      : undefined;
    parseHiddenGroups(fromDb).forEach((g) => hidden.add(g));
  } catch {
    // No row (or table) yet: env setting only.
  }
  return hidden;
}

/**
 * Every visible unit with its group, minus hidden groups. Pass `site` to keep
 * only the groups that site's unit pages serve; omit it for the All units page.
 */
export async function getGroupedProperties(options: { site?: SiteId } = {}) {
  const [properties, hidden] = await Promise.all([getPropertiesWithOverrides(), getHiddenGroups()]);
  return properties
    .map((p) => ({ ...p, group: groupForProperty(p) }))
    .filter((p) => !hidden.has(p.group))
    .filter((p) => !options.site || getGroup(p.group).site === options.site);
}

// ── Availability search across all units ────────────────────────────────
// Given a date range + minimum guests, returns which Pensacola units are
// open for the whole stay, with per-stay pricing.
//
// Calendar convention (see CLAUDE.md): a calendar entry's date key = the
// checkout date for that night. A stay checkIn→checkOut occupies the nights
// keyed (checkIn, checkOut] — i.e. date > checkIn AND date <= checkOut.
// A unit is considered unavailable only if one of those nights is explicitly
// blocked (an entry exists with is_available !== 1). Missing entries are
// treated as available, matching the property detail calendar behavior.
export type AvailabilityResult = {
  id: number;
  available: boolean;
  nights: number;
  nightly: number;
  subtotal: number;
  cleaning: number;
  total: number;
};

const CLEANING_FEE = 65;

// Live Hospitable availability for one stay (Hospitable calendar dates are the
// night that starts that day: nights checkIn … checkOut−1). undefined when the
// unit isn't mapped or Hospitable can't be reached (use the Hostaway data then).
async function getHospitableStay(
  sitePropertyId: number,
  checkIn: string,
  checkOut: string
): Promise<{ available: boolean; subtotal: number } | undefined> {
  const unit = getHospitableUnit(sitePropertyId);
  if (!unit || !isHospitableConfigured()) return undefined;
  try {
    const nights = daysBetween(checkIn, checkOut);
    const calendar = await getHospitableCalendar(unit.hospitablePropertyId, checkIn, checkOut, { timeoutMs: 6000 });
    const byDate = new Map(calendar.map((n) => [n.date, n]));
    let available = true;
    let subtotalCents = 0;
    for (let i = 0; i < nights; i++) {
      const night = byDate.get(addDays(checkIn, i));
      if (!night || !night.available || night.priceCents === null) available = false;
      subtotalCents += night?.priceCents ?? 0;
    }
    const arrival = byDate.get(checkIn);
    if (!arrival || arrival.closedForCheckin || byDate.get(checkOut)?.closedForCheckout) available = false;
    if (nights < Math.max(DIRECT_MIN_NIGHTS, arrival?.minStay || 0)) available = false;
    return { available, subtotal: Math.round(subtotalCents / 100) };
  } catch (err) {
    console.warn("HOSPITABLE_SEARCH_FAILED:", unit.label, err instanceof Error ? err.message : err);
    return undefined;
  }
}

export async function searchAvailability(
  checkIn: string,
  checkOut: string,
  minGuests: number = 1
): Promise<{ nights: number; results: AvailabilityResult[] }> {
  // Parse as UTC midnight so keys line up with Prisma @db.Date values.
  const start = new Date(`${checkIn}T00:00:00.000Z`);
  const end = new Date(`${checkOut}T00:00:00.000Z`);
  const nights = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (isNaN(nights) || nights <= 0) return { nights: 0, results: [] };

  const properties = await getPropertiesWithOverrides("Pensacola");

  const listingIds = properties
    .map((p) => p.hostaway_property_id)
    .filter((id): id is string => Boolean(id));

  // Window: date > checkIn AND date <= checkOut  →  gte checkIn+1, lte checkOut
  const windowStart = new Date(start);
  windowStart.setUTCDate(windowStart.getUTCDate() + 1);

  const calendar = listingIds.length
    ? await prisma.calendarDay.findMany({
        where: {
          hostaway_listing_id: { in: listingIds },
          date: { gte: windowStart, lte: end },
        },
        select: {
          hostaway_listing_id: true,
          date: true,
          is_available: true,
          price: true,
        },
      })
    : [];

  // Group calendar entries by listing id.
  const byListing = new Map<
    string,
    { blocked: boolean; priceByKey: Record<string, number> }
  >();
  for (const d of calendar) {
    const id = d.hostaway_listing_id;
    if (!id) continue;
    const key =
      d.date instanceof Date
        ? d.date.toISOString().split("T")[0]
        : String(d.date).split("T")[0];
    let entry = byListing.get(id);
    if (!entry) {
      entry = { blocked: false, priceByKey: {} };
      byListing.set(id, entry);
    }
    if (d.is_available !== 1) entry.blocked = true;
    if (d.price) entry.priceByKey[key] = d.price;
  }

  // Precompute the window date keys once.
  const windowKeys: string[] = [];
  for (let i = 1; i <= nights; i++) {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() + i);
    windowKeys.push(d.toISOString().split("T")[0]);
  }

  const eligible = properties.filter((p) => (p.person_capacity || 2) >= minGuests);
  const live = await Promise.all(eligible.map((p) => getHospitableStay(p.id, checkIn, checkOut)));

  const results: AvailabilityResult[] = [];
  eligible.forEach((p, index) => {
    const hospitable = live[index];
    const entry = p.hostaway_property_id
      ? byListing.get(p.hostaway_property_id)
      : undefined;
    const available = hospitable ? hospitable.available : !(entry?.blocked ?? false);
    const fallback = p.base_price || 65;
    let subtotal = 0;
    if (hospitable) {
      subtotal = hospitable.subtotal;
    } else {
      for (const key of windowKeys) {
        subtotal += entry?.priceByKey[key] || fallback;
      }
    }
    results.push({
      id: p.id,
      available,
      nights,
      nightly: Math.round(subtotal / nights),
      subtotal,
      cleaning: CLEANING_FEE,
      total: subtotal + CLEANING_FEE,
    });
  });

  return { nights, results };
}

export async function getPropertyWithOverride(id: number) {
  const property = await prisma.property.findUnique({
    where: { id },
    include: {
      knowledge: true,
      websiteOverride: true,
    },
  });
  if (!property) return null;

  // Check visibility
  if (property.websiteOverride?.visible_on_website === false) return null;

  const o = property.websiteOverride;
  const hospitableFrom = await getHospitableFromPrice(property.id);
  const fromPrices = hospitableFrom === undefined && property.hostaway_property_id
    ? await getFromPriceMap([property.hostaway_property_id])
    : {};
  const price = resolveDisplayPrice(
    o?.website_base_price,
    hospitableFrom ?? (property.hostaway_property_id ? fromPrices[property.hostaway_property_id] : undefined),
    property.base_price
  );
  const storedImages: string[] = (() => {
    const src = o?.website_images || property.listing_images;
    if (!src) return [];
    if (Array.isArray(src)) return src as string[];
    try { return JSON.parse(src as string); } catch { return []; }
  })();
  const images = await photosForProperty(property.id, storedImages);
  return {
    ...property,
    name: o?.website_name || property.name,
    displayName: o?.website_name || property.name,
    description: o?.website_description || property.description,
    displayDescription: o?.website_description || property.description,
    base_price: price,
    displayPrice: price,
    tags: o?.tags ?? [],
    images,
    amenityList: property.amenities
      ? property.amenities.split(", ").filter(Boolean)
      : [],
    knowledgeMap: Object.fromEntries(
      property.knowledge.map((k) => [k.field_name, k.field_value])
    ),
  };
}
