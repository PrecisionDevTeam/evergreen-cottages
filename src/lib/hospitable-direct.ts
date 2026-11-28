/**
 * Hospitable Direct booking widgets, one per unit page.
 *
 * Map: site property id (the number in /properties/[id]) → unit → Hospitable
 * property id → widget code.
 *
 * HOW TO ADD THE WIDGET CODES (Noah, once, in Hospitable):
 *   1. Direct → Overview → Self-hosted sites → Add a site (or open the existing one).
 *   2. Tick each Evergreen unit and enter its page URL:
 *      https://www.evergreencottagespensacola.com/properties/<site id below>
 *   3. Either "Export widget codes" (pick "Any other website") or, per unit,
 *      ⋯ → Copy widget code.
 *   4. Paste each unit's code, exactly as Hospitable gives it, into `widgetCode`
 *      below (keep it in a template string), then deploy.
 *
 * Until a unit has a code, its page shows a "call or text to book" card instead
 * of a booking form. Hospitable's rules: HTTPS, one widget per page, container
 * at least 320px wide and 900px tall — HospitableBookingWidget handles those.
 *
 * Hospitable property ids below come from the Hospitable account (Nov 27, 2026).
 */

export type HospitableWidgetEntry = {
  /** Unit label at 3801 Mobile Hwy, e.g. "Unit 1". */
  unit: string;
  /** Hospitable property id (UUID) for this unit. */
  hospitablePropertyId: string;
  /** Widget code copied from Hospitable Direct. null until supplied. */
  widgetCode: string | null;
};

export const HOSPITABLE_WIDGETS: Readonly<Record<number, HospitableWidgetEntry>> = {
  11: { unit: "Unit 1", hospitablePropertyId: "249ec2cb-82e0-4248-b0e0-263ac883f345", widgetCode: null },
  21: { unit: "Unit 2", hospitablePropertyId: "820fe9ad-05ce-4e2d-897c-c80a39d87b5f", widgetCode: null },
  22: { unit: "Unit 3", hospitablePropertyId: "a4ba0ead-6498-48e4-8dd0-e5694cd863c1", widgetCode: null },
  23: { unit: "Unit 4", hospitablePropertyId: "40a01f32-2928-4710-9f1a-c68096a673a9", widgetCode: null },
  17: { unit: "Unit 5", hospitablePropertyId: "34f75670-3f9f-4ceb-a7e6-2b9eeef30869", widgetCode: null },
  19: { unit: "Unit 6", hospitablePropertyId: "318b0d37-0fa2-4c5c-9963-0208da2aebcc", widgetCode: null },
  30: { unit: "Unit 8", hospitablePropertyId: "8a421c12-6f15-432d-8f71-2c9ea7b879a9", widgetCode: null },
  25: { unit: "Unit 9", hospitablePropertyId: "9b23866e-8e8b-446c-8ecd-85993df60f70", widgetCode: null },
  14: { unit: "Unit 10", hospitablePropertyId: "c3e5b3f8-3a26-478c-8e9b-98b24fb81283", widgetCode: null },
  24: { unit: "Unit 11", hospitablePropertyId: "3fbd5cad-8b4b-40af-b02c-291d1271d3cc", widgetCode: null },
  27: { unit: "Unit 12", hospitablePropertyId: "95d3af40-db3f-4b51-a56b-2d1e564a9d15", widgetCode: null },
  26: { unit: "Unit 13", hospitablePropertyId: "e096a9fb-79cc-4ac3-9988-fdef2c6e0dbd", widgetCode: null },
  29: { unit: "Unit 14", hospitablePropertyId: "2ef5f7d8-ed2d-4251-b271-fbd0011c358c", widgetCode: null },
  18: { unit: "Unit 15", hospitablePropertyId: "f7c484b2-3258-4c4e-9190-01b98f2fc3f0", widgetCode: null },
  16: { unit: "Unit 17", hospitablePropertyId: "9c426c89-adae-467c-a418-20fd44281b20", widgetCode: null },
  12: { unit: "Unit 18", hospitablePropertyId: "2258d217-6b3b-4ba7-837c-c64a5070a9e3", widgetCode: null },
  28: { unit: "Unit 19", hospitablePropertyId: "8e61abc6-0663-4132-bb0f-aba276304c9c", widgetCode: null },
};

export function getHospitableWidget(sitePropertyId: number): HospitableWidgetEntry | null {
  return HOSPITABLE_WIDGETS[sitePropertyId] ?? null;
}
