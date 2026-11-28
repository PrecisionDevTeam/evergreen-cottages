import { NextApiRequest, NextApiResponse } from "next";
import { verifyOrigin, rateLimit, safeString } from "../../lib/api-security";
import { SITE } from "../../lib/site";
import { getStripe } from "../../lib/stripe-accounts";

const GIFT_AMOUNTS = [50, 100, 150, 200, 250, 500];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 10)) return;

  const { amount } = req.body;
  const senderName = safeString(req.body.senderName) || "Anonymous";
  const recipientName = safeString(req.body.recipientName);
  const message = safeString(req.body.message, 200);

  if (!amount || !GIFT_AMOUNTS.includes(Number(amount))) {
    return res.status(400).json({ error: "Invalid gift card amount" });
  }

  try {
    // Gift cards are sold by the site, so they're paid into the site's account.
    const session = await getStripe(SITE.stripeAccount).checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `Evergreen Cottages Gift Card — $${amount}`,
              description: recipientName
                ? `Gift for ${recipientName}${message ? `: "${message}"` : ""}`
                : "A stay at Evergreen Cottages in Pensacola, FL",
            },
            unit_amount: Number(amount) * 100,
          },
          quantity: 1,
        },
      ],
      metadata: {
        type: "gift_card",
        amount: String(amount),
        senderName: senderName || "Anonymous",
        recipientName: recipientName || "",
        message: message || "",
      },
      // Hardcoded per-site origins (never NEXT_PUBLIC_BASE_URL — it pointed at the Railway URL).
      success_url: `${SITE.origin}/booking/gift-success?session_id={CHECKOUT_SESSION_ID}&acct=${SITE.stripeAccount}`,
      cancel_url: `${SITE.origin}/gift-cards`,
    });

    return res.status(200).json({ url: session.url });
  } catch (error) {
    return res.status(500).json({ error: "Checkout failed. Please try again or call (510) 822-7060." });
  }
}
