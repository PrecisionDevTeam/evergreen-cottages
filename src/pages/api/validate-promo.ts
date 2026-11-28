import { NextApiRequest, NextApiResponse } from "next";
import { verifyOrigin, rateLimit } from "../../lib/api-security";
import { SITE } from "../../lib/site";
import { getStripe } from "../../lib/stripe-accounts";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 20)) return;

  const { code } = req.body;
  if (!code || typeof code !== "string") {
    return res.status(400).json({ error: "Missing promo code" });
  }

  try {
    // Look up promotion code in Stripe
    // Promo codes live in the Stripe account this site charges into.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const promoCodes: any = await getStripe(SITE.stripeAccount).promotionCodes.list({
      code: code.toUpperCase().trim(),
      active: true,
      limit: 1,
    });

    if (promoCodes.data.length === 0) {
      return res.status(200).json({ valid: false, error: "Invalid or expired promo code" });
    }

    const promo = promoCodes.data[0];
    const coupon = promo.coupon;

    return res.status(200).json({
      valid: true,
      promoId: promo.id,
      discount: coupon.percent_off
        ? { type: "percent", value: coupon.percent_off }
        : { type: "amount", value: (coupon.amount_off || 0) / 100 },
      name: coupon.name || code.toUpperCase(),
    });
  } catch (error) {
    return res.status(200).json({ valid: false, error: "Could not validate code" });
  }
}
