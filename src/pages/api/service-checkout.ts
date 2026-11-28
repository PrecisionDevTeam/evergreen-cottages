import { NextApiRequest, NextApiResponse } from "next";
import { prisma } from "../../lib/db";
import { verifyOrigin, rateLimit, safeString } from "../../lib/api-security";
import { getGroup, groupForProperty } from "../../lib/property-groups";
import { SITE } from "../../lib/site";
import { getStripe, type StripeAccountId } from "../../lib/stripe-accounts";

const SERVICES: Record<string, { name: string; amount: number; description: string }> = {
  "airport-pickup": { name: "Airport Pickup", amount: 2500, description: "One-way airport pickup from Pensacola International Airport" },
  "airport-dropoff": { name: "Airport Drop-off", amount: 2500, description: "One-way airport drop-off to Pensacola International Airport" },
  "early-checkin-standard": { name: "Early Check-in (1 PM)", amount: 2500, description: "Standard early check-in at 1:00 PM" },
  "early-checkin-super": { name: "Super Early Check-in (7 AM)", amount: 4000, description: "Super early check-in at 7:00 AM" },
  "pet-fee": { name: "Pet Fee", amount: 5000, description: "$50 per pet per stay" },
  "gaming-wifi": { name: "Gaming WiFi", amount: 1000, description: "High-speed gaming WiFi upgrade for your stay" },
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 10)) return;

  const { serviceId, quantity: rawQty } = req.body;
  const guestName = safeString(req.body.guestName) || "Guest";
  const propertyName = safeString(req.body.propertyName);
  const unitLabel = safeString(req.body.unitLabel) || "";
  const flightInfo = safeString(req.body.flightInfo) || "";
  const quantity = Math.min(Math.max(1, Math.floor(Number(rawQty) || 1)), 10);

  const service = SERVICES[serviceId];
  if (!service) {
    return res.status(400).json({ error: "Invalid service" });
  }

  try {
    // Look up current/upcoming reservation by unit number to get dates + email
    let resolvedEmail: string | undefined;
    let checkInDate = "";
    let checkOutDate = "";
    // Money goes to the account that owns the unit (Pensacola units → Pensacola
    // Ventures); if no unit matches, to this site's account.
    let stripeAccount: StripeAccountId = SITE.stripeAccount;
    // Digits-only to prevent substring injection across unit names
    const sanitizedUnit = unitLabel.replace(/\D/g, "");
    if (sanitizedUnit) {
      try {
        const now = new Date();
        const property = await prisma.property.findFirst({
          where: { name: { equals: `unit ${sanitizedUnit}`, mode: "insensitive" } },
        });
        if (property) {
          stripeAccount = getGroup(groupForProperty(property)).stripeAccount;
          // Current active stay only — avoids leaking a future guest's data
          const reservation = await prisma.reservation.findFirst({
            where: {
              property_id: property.id,
              status: { notIn: ["cancelled", "canceled", "declined", "inquiry"] },
              check_in: { lte: now },
              check_out: { gte: now },
            },
            orderBy: { check_in: "desc" },
          });
          if (reservation) {
            // No email pre-fill on unauthenticated form — only capture dates for notification
            checkInDate = reservation.check_in?.toISOString().split("T")[0] ?? "";
            checkOutDate = reservation.check_out?.toISOString().split("T")[0] ?? "";
          }
        }
      } catch {
        // Non-blocking
      }
    }

    const session = await getStripe(stripeAccount).checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",
      ...(resolvedEmail ? { customer_email: resolvedEmail } : {}),
      phone_number_collection: { enabled: true },
      payment_intent_data: {
        description: `${service.name}${guestName !== "Guest" ? ` — ${guestName}` : ""}${propertyName ? ` at ${propertyName}` : ""}${unitLabel ? ` Unit ${unitLabel}` : ""}`,
      },
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `${service.name}${propertyName ? ` — ${propertyName}` : ""}${guestName !== "Guest" ? ` — ${guestName}` : ""}`.slice(0, 250),
              description: `${service.description}${unitLabel ? ` | Unit ${unitLabel}` : ""}`,
            },
            unit_amount: service.amount,
          },
          quantity,
        },
      ],
      metadata: {
        type: "service",
        serviceId,
        serviceName: service.name,
        guestName: guestName || "Guest",
        propertyName: propertyName || "",
        unitLabel: unitLabel || "",
        checkInDate: checkInDate || "",
        checkOutDate: checkOutDate || "",
        flightInfo: flightInfo || "",
        quantity: String(quantity),
      },
      // Hardcoded per-site origins (never NEXT_PUBLIC_BASE_URL — it pointed at the Railway URL).
      success_url: `${SITE.origin}/booking/service-success?session_id={CHECKOUT_SESSION_ID}&acct=${stripeAccount}`,
      cancel_url: `${SITE.origin}/services`,
    });

    return res.status(200).json({ url: session.url });
  } catch (error) {
    return res.status(500).json({ error: "Checkout failed. Please try again or call (510) 822-7060." });
  }
}
