/**
 * Site property id (properties.id in the shared database) → Hospitable property.
 *
 * Hospitable is the channel manager (Nov 2026). It holds availability, nightly
 * prices, fees, taxes and photos, and online bookings are created there as
 * manual reservations (src/lib/direct-booking.ts). A unit without an entry
 * here can't be booked online; its page shows the call-or-text card.
 *
 * The 17 Evergreen units are listed below. Add Stay with Precision units here,
 * or without a code change through the HOSPITABLE_PROPERTY_MAP env var:
 * JSON {"<site property id>": "<Hospitable property UUID>"}. Env entries win.
 * Map a unit only when you're sure of the match: bookings land on that UUID.
 *
 * `coverPhoto` is the Hospitable cover image, used when the photo API can't be
 * reached (or HOSPITABLE_API_TOKEN isn't set yet).
 */

export type HospitableUnit = {
  sitePropertyId: number;
  label: string;
  hospitablePropertyId: string;
  coverPhoto: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BUILT_IN: Record<number, Omit<HospitableUnit, "sitePropertyId">> = {
  11: { label: "Unit 1", hospitablePropertyId: "249ec2cb-82e0-4248-b0e0-263ac883f345", coverPhoto: "https://assets.hospitable.com/property_images/2479135/upl4XuWZkNOlUaw2IJt7Yu0XM8dmYCktX7N42J01.jpg" },
  21: { label: "Unit 2", hospitablePropertyId: "820fe9ad-05ce-4e2d-897c-c80a39d87b5f", coverPhoto: "https://assets.hospitable.com/property_images/2479144/XIHVJOdLkKwDHmSC3duBkW1YV1h2badVEDVzYYnX.jpg" },
  22: { label: "Unit 3", hospitablePropertyId: "a4ba0ead-6498-48e4-8dd0-e5694cd863c1", coverPhoto: "https://assets.hospitable.com/property_images/2479146/eoB8phddT9VUkK9qfI6ejr39oidX6TE9JuoAEszs.jpg" },
  23: { label: "Unit 4", hospitablePropertyId: "40a01f32-2928-4710-9f1a-c68096a673a9", coverPhoto: "https://assets.hospitable.com/property_images/2479147/NZABlQmI6MJCChyd22ZKJd90LoOtX04a7uy042EU.jpg" },
  17: { label: "Unit 5", hospitablePropertyId: "34f75670-3f9f-4ceb-a7e6-2b9eeef30869", coverPhoto: "https://assets.hospitable.com/property_images/2479140/98gsaH8u6lT0XWAid4gh4yQOgzMMvcmlwn8t01BT.jpg" },
  19: { label: "Unit 6", hospitablePropertyId: "318b0d37-0fa2-4c5c-9963-0208da2aebcc", coverPhoto: "https://assets.hospitable.com/property_images/2479142/hGuUpA4066R639sOYbLfJgHdUyqsN0t5wM27TCup.jpg" },
  30: { label: "Unit 8", hospitablePropertyId: "8a421c12-6f15-432d-8f71-2c9ea7b879a9", coverPhoto: "https://assets.hospitable.com/property_images/2479148/rkdZV0Lq3v1laQGHwhth443TKphjSDCKKS35j5zv.jpg" },
  25: { label: "Unit 9", hospitablePropertyId: "9b23866e-8e8b-446c-8ecd-85993df60f70", coverPhoto: "https://assets.hospitable.com/property_images/2479150/UsxGuab5u4DONBNnKdw3FFnWAw1HTRsYYo9Vww5q.jpg" },
  14: { label: "Unit 10", hospitablePropertyId: "c3e5b3f8-3a26-478c-8e9b-98b24fb81283", coverPhoto: "https://assets.hospitable.com/property_images/2479137/MdYQO2CY77ta1TvL5Eu1O4nQm89Y2nSlMGx1L8SH.jpg" },
  24: { label: "Unit 11", hospitablePropertyId: "3fbd5cad-8b4b-40af-b02c-291d1271d3cc", coverPhoto: "https://assets.hospitable.com/property_images/2479149/cnLCbFnFtHKWSmXDzPeKm5rv5hOdHBlZI1zVxC5z.jpg" },
  27: { label: "Unit 12", hospitablePropertyId: "95d3af40-db3f-4b51-a56b-2d1e564a9d15", coverPhoto: "https://assets.hospitable.com/property_images/2479153/X9fLXS13CNMPUILFPYAJuTwx8hiUAnIb7GBu7NcK.jpg" },
  26: { label: "Unit 13", hospitablePropertyId: "e096a9fb-79cc-4ac3-9988-fdef2c6e0dbd", coverPhoto: "https://assets.hospitable.com/property_images/2479152/kMeh5EsKjwx6BwwLn1hA2DBEA4prnntWZN1P3sEz.jpg" },
  29: { label: "Unit 14", hospitablePropertyId: "2ef5f7d8-ed2d-4251-b271-fbd0011c358c", coverPhoto: "https://assets.hospitable.com/property_images/2479151/eRVhZAhi3XUjJrot8HbEwH4MNJO4BVTvufzjLV9I.jpg" },
  18: { label: "Unit 15", hospitablePropertyId: "f7c484b2-3258-4c4e-9190-01b98f2fc3f0", coverPhoto: "https://assets.hospitable.com/property_images/2479141/LUJgiK8pW3AhJGfwOZ4eTQ5G80QbXr5hQdXrBwW9.jpg" },
  16: { label: "Unit 17", hospitablePropertyId: "9c426c89-adae-467c-a418-20fd44281b20", coverPhoto: "https://assets.hospitable.com/property_images/2479139/OvExaaNbECLyt5Fbq1XzZI4ZYCSCoIHv17x85kRq.jpg" },
  12: { label: "Unit 18", hospitablePropertyId: "2258d217-6b3b-4ba7-837c-c64a5070a9e3", coverPhoto: "https://assets.hospitable.com/property_images/2479136/wAuIq2XxWlsycHmPazt7KTQBuXvNsuIO4mms62Aw.jpg" },
  28: { label: "Unit 19", hospitablePropertyId: "8e61abc6-0663-4132-bb0f-aba276304c9c", coverPhoto: "https://assets.hospitable.com/property_images/2479154/9gRCYZAtKRZSZ2k5vQF7g6MMayhOa0qTxbN4hWiC.jpg" },
};

let envCache: { raw: string; map: Record<number, string> } | null = null;

/** Extra mappings from HOSPITABLE_PROPERTY_MAP (bad entries are ignored with a warning). */
function envMappings(): Record<number, string> {
  const raw = (process.env.HOSPITABLE_PROPERTY_MAP || "").trim();
  if (envCache && envCache.raw === raw) return envCache.map;
  const map: Record<number, string> = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(parsed)) {
        const id = Number(key);
        if (Number.isInteger(id) && id > 0 && typeof value === "string" && UUID_RE.test(value.trim())) {
          map[id] = value.trim().toLowerCase();
        } else {
          console.warn(`HOSPITABLE_PROPERTY_MAP: skipped entry ${key}`);
        }
      }
    } catch {
      console.warn("HOSPITABLE_PROPERTY_MAP is not valid JSON; ignoring it.");
    }
  }
  envCache = { raw, map };
  return map;
}

/** The Hospitable property for a site property id, or null when it isn't mapped. */
export function getHospitableUnit(sitePropertyId: number): HospitableUnit | null {
  const fromEnv = envMappings()[sitePropertyId];
  const builtIn = BUILT_IN[sitePropertyId];
  if (fromEnv) {
    const sameUnit = builtIn && builtIn.hospitablePropertyId === fromEnv;
    return {
      sitePropertyId,
      label: builtIn?.label || `Property ${sitePropertyId}`,
      hospitablePropertyId: fromEnv,
      coverPhoto: sameUnit ? builtIn.coverPhoto : null,
    };
  }
  return builtIn ? { sitePropertyId, ...builtIn } : null;
}

/** Every mapped unit (built-in plus env). */
export function listHospitableUnits(): HospitableUnit[] {
  const ids = new Set<number>([
    ...Object.keys(BUILT_IN).map(Number),
    ...Object.keys(envMappings()).map(Number),
  ]);
  return Array.from(ids)
    .map((id) => getHospitableUnit(id))
    .filter((u): u is HospitableUnit => u !== null);
}
