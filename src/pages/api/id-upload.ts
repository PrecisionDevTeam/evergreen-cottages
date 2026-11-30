import { NextApiRequest, NextApiResponse } from "next";
import { verifyOrigin, rateLimit } from "../../lib/api-security";
import { ID_PHOTO_LABELS, isIdPhotoKind, isValidBookingRef, signIdReceipt } from "../../lib/id-receipts";

export const config = {
  api: {
    bodyParser: {
      sizeLimit: "10mb",
    },
  },
};

/**
 * Guest ID photos → data hub (stored on its volume, posted to Discord).
 *
 * Direct booking (before payment): { photo, kind: "id" | "selfie" | "card",
 * bookingRef, guestName, guestEmail, propertyName } → { success, receipt }.
 * The receipt is required by /api/checkout (see src/lib/id-receipts.ts).
 *
 * Older flow (after payment, success page): { photo, stripeSessionId, ... }.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!verifyOrigin(req, res)) return;
  if (!rateLimit(req, res, 12)) return;

  const { photo, guestName, guestEmail, propertyName, stripeSessionId, kind, bookingRef } = req.body || {};

  if (!photo) {
    return res.status(400).json({ error: "No photo provided" });
  }

  const directBooking = kind !== undefined || bookingRef !== undefined;
  if (directBooking && (!isIdPhotoKind(kind) || !isValidBookingRef(bookingRef))) {
    return res.status(400).json({ error: "Invalid upload" });
  }

  const dataHubUrl = process.env.DATA_HUB_URL || "https://hostaway-data-hub-production-ffd2.up.railway.app";

  try {
    // Photo comes as base64 data URL from client
    const base64Match = String(photo).match(/^data:(image\/\w+);base64,(.+)$/);
    if (!base64Match) {
      return res.status(400).json({ error: "Invalid photo format" });
    }

    const contentType = base64Match[1];
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(contentType)) {
      return res.status(400).json({ error: "Invalid file type. Use JPEG, PNG, or WebP." });
    }

    const photoBuffer = Buffer.from(base64Match[2], "base64");
    if (photoBuffer.length > 10 * 1024 * 1024) {
      return res.status(400).json({ error: "Photo too large (max 10 MB)" });
    }
    if (photoBuffer.length < 2048) {
      return res.status(400).json({ error: "That photo looks empty. Please take it again." });
    }

    // Direct bookings need a signed receipt; refuse early if the site can't sign one.
    const receipt = directBooking ? signIdReceipt(bookingRef, kind) : null;
    if (directBooking && !receipt) {
      console.error("ID_UPLOAD_NO_SIGNING_KEY: set ID_UPLOAD_SECRET or WEBHOOK_SECRET");
      return res.status(503).json({ error: "Uploads are unavailable right now. Please call or text (510) 822-7060." });
    }

    const blob = new Blob([photoBuffer], { type: contentType });
    const ext = contentType.split("/")[1] || "jpg";
    const name = String(guestName || "").slice(0, 70);

    const formData = new FormData();
    formData.append("photo", blob, `id.${ext}`);
    // The data hub files each upload under this key; one folder per photo.
    formData.append("stripeSessionId", directBooking ? `${bookingRef}_${kind}` : String(stripeSessionId || "").slice(0, 100));
    formData.append("guestName", directBooking ? `${name} (${ID_PHOTO_LABELS[kind as keyof typeof ID_PHOTO_LABELS]})`.slice(0, 100) : name);
    formData.append("guestEmail", String(guestEmail || "").slice(0, 100));
    formData.append("propertyName", String(propertyName || "").slice(0, 100));

    const response = await fetch(`${dataHubUrl}/id-verification/upload`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.WEBHOOK_SECRET || ""}`,
      },
      body: formData,
    });

    if (response.ok) {
      return res.status(200).json(directBooking ? { success: true, receipt } : { success: true });
    }

    console.error("ID_UPLOAD_FAILED:", response.status);
    return res.status(502).json({ error: "Upload failed. Please try again." });
  } catch {
    return res.status(502).json({ error: "Connection error. Please try again." });
  }
}
