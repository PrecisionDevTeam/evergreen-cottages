import { NextApiRequest, NextApiResponse } from "next";
import { verifyOrigin, rateLimit } from "../../lib/api-security";
import { getHiddenGroups, getPropertyWithOverride } from "../../lib/db";
import { QuoteError, quoteDirectStay, toPublicQuote } from "../../lib/direct-booking";
import { groupForProperty } from "../../lib/property-groups";

/**
 * Live price for a stay: POST { propertyId, checkIn, checkOut, adults, children?, pets? }.
 * 200 { ok: true, quote } or { ok: false, code, error } with 4xx/503.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 40)) return;

  const { propertyId, checkIn, checkOut, adults, children, pets } = req.body || {};
  const id = Number(propertyId);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) {
    return res.status(400).json({ ok: false, code: "invalid", error: "Invalid property" });
  }

  try {
    const property = await getPropertyWithOverride(id);
    const group = property ? groupForProperty(property) : null;
    if (!property || !group || (await getHiddenGroups()).has(group)) {
      return res.status(404).json({ ok: false, code: "invalid", error: "Property not found" });
    }

    const quote = await quoteDirectStay({
      sitePropertyId: id,
      group,
      checkIn: String(checkIn || ""),
      checkOut: String(checkOut || ""),
      adults: Number(adults ?? 1),
      children: Number(children ?? 0),
      pets: Number(pets ?? 0),
      maxGuests: property.person_capacity,
      petsAllowed: property.pets_allowed,
    });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ ok: true, quote: toPublicQuote(quote) });
  } catch (err) {
    if (err instanceof QuoteError) {
      const status = err.code === "upstream" ? 503 : err.code === "not_bookable" ? 409 : 422;
      return res.status(status).json({ ok: false, code: err.code, error: err.message });
    }
    console.error("QUOTE_FAILED:", err instanceof Error ? err.message : err);
    return res.status(500).json({ ok: false, code: "upstream", error: "Something went wrong. Please try again." });
  }
}
