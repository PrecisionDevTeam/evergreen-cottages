/**
 * Unit photos. The old photos lived on Hostaway's S3 bucket and stopped
 * loading when the Hostaway listings were removed, so mapped units now use
 * their Hospitable gallery:
 *   1. Photos set on the website (website_property_overrides) that aren't on
 *      Hostaway's S3 still win.
 *   2. Otherwise the Hospitable gallery (needs HOSPITABLE_API_TOKEN; cached 6h).
 *   3. Otherwise the Hospitable cover photo saved in hospitable-properties.ts.
 */
import { getImages, isHospitableConfigured } from "./hospitable";
import { getHospitableUnit } from "./hospitable-properties";

const HOSTAWAY_S3_RE = /hostaway-platform\.s3[.-]/i;

export function isDeadHostawayPhoto(url: string): boolean {
  return HOSTAWAY_S3_RE.test(url);
}

export async function photosForProperty(sitePropertyId: number, current: string[]): Promise<string[]> {
  const kept = current.filter((url) => typeof url === "string" && url && !isDeadHostawayPhoto(url));
  if (kept.length > 0) return kept;
  const unit = getHospitableUnit(sitePropertyId);
  if (!unit) return current;
  if (isHospitableConfigured()) {
    try {
      const images = await getImages(unit.hospitablePropertyId, { timeoutMs: 4000 });
      if (images.length > 0) return images.map((img) => img.url);
    } catch (err) {
      console.warn("HOSPITABLE_PHOTOS_FAILED:", unit.label, err instanceof Error ? err.message : err);
    }
  }
  return unit.coverPhoto ? [unit.coverPhoto] : current;
}
