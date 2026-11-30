/**
 * Receipts for the ID photos a direct-booking guest uploads before paying.
 *
 * Every direct booking needs three photos: government ID, a selfie (face
 * match) and the payment card with the number covered and the name showing
 * (card name must match the ID). /api/id-upload forwards each photo to the
 * data hub and returns a signed receipt; /api/checkout refuses to start a
 * payment without all three receipts for the booking reference.
 *
 * Key: ID_UPLOAD_SECRET, falling back to WEBHOOK_SECRET (already set on the
 * site). Receipts are stateless HMACs, valid for 6 hours.
 */
import { createHmac, timingSafeEqual } from "crypto";

export const ID_PHOTO_KINDS = ["id", "selfie", "card"] as const;
export type IdPhotoKind = (typeof ID_PHOTO_KINDS)[number];

export const ID_PHOTO_LABELS: Record<IdPhotoKind, string> = {
  id: "government ID",
  selfie: "selfie",
  card: "payment card (number covered)",
};

const RECEIPT_TTL_SECONDS = 6 * 60 * 60;
const BOOKING_REF_RE = /^[A-Za-z0-9]{16,40}$/;

export function isIdPhotoKind(value: unknown): value is IdPhotoKind {
  return typeof value === "string" && (ID_PHOTO_KINDS as readonly string[]).includes(value);
}

export function isValidBookingRef(value: unknown): value is string {
  return typeof value === "string" && BOOKING_REF_RE.test(value);
}

function signingKey(): string | null {
  const key = (process.env.ID_UPLOAD_SECRET || process.env.WEBHOOK_SECRET || "").trim();
  return key.length >= 8 ? key : null;
}

function signature(key: string, ref: string, kind: IdPhotoKind, exp: number): string {
  return createHmac("sha256", key).update(`id-receipt:v1:${ref}:${kind}:${exp}`).digest("base64url");
}

/** Returns a receipt for an uploaded photo, or null when no signing key is set. */
export function signIdReceipt(ref: string, kind: IdPhotoKind, nowSeconds = Math.floor(Date.now() / 1000)): string | null {
  const key = signingKey();
  if (!key) return null;
  const exp = nowSeconds + RECEIPT_TTL_SECONDS;
  return `v1.${kind}.${exp}.${signature(key, ref, kind, exp)}`;
}

export function verifyIdReceipt(
  receipt: unknown,
  ref: string,
  kind: IdPhotoKind,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  const key = signingKey();
  if (!key || typeof receipt !== "string" || receipt.length > 200) return false;
  const parts = receipt.split(".");
  if (parts.length !== 4 || parts[0] !== "v1" || parts[1] !== kind) return false;
  const exp = Number(parts[2]);
  if (!Number.isInteger(exp) || exp < nowSeconds) return false;
  const expected = Buffer.from(signature(key, ref, kind, exp));
  const given = Buffer.from(parts[3]);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** True when the receipts object holds a valid receipt for every required photo. */
export function hasAllIdReceipts(receipts: unknown, ref: string): boolean {
  if (!receipts || typeof receipts !== "object") return false;
  const r = receipts as Record<string, unknown>;
  return ID_PHOTO_KINDS.every((kind) => verifyIdReceipt(r[kind], ref, kind));
}
