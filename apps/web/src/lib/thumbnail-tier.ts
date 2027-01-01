import { getAbsoluteThumbnailUrl, type SharedImage } from './data-management-client';
import { aspectRatioOf } from './justified-layout';

/** Longest-side bound the server fits each thumbnail tier into (see `share.py` `size` query param). */
const THUMBNAIL_TIER_PX: Record<string, number> = { '1x': 256, '2x': 512, '3x': 768, '4x': 1024 };
/**
 * Ordered smallest-first; `selectThumbnailTier` takes the first tier that covers the request.
 * `3x` exists for the retina case: a tile around 330 CSS px needs 660 device px at DPR 2, which
 * `2x` misses and `4x` overshoots by 364 px of longest side on every tile in the grid.
 */
const THUMBNAIL_TIERS = ['1x', '2x', '3x', '4x'] as const;
/** Device pixel ratios above 2 cost bytes without a matching gain in perceived sharpness. */
const MAX_EFFECTIVE_DPR = 2;

/**
 * Smallest tier whose delivered pixels cover the rendered bounds. The server fits the image
 * inside a square of `tier` px, so a small source never gains from a larger tier.
 */
export function selectThumbnailTier(
  renderedWidth: number,
  renderedHeight: number,
  sourceWidth: number | null | undefined,
  sourceHeight: number | null | undefined,
  devicePixelRatio: number
): string {
  const needed = Math.max(renderedWidth, renderedHeight) * Math.min(devicePixelRatio, MAX_EFFECTIVE_DPR);
  const sourceLongestSide =
    sourceWidth && sourceHeight ? Math.max(sourceWidth, sourceHeight) : Number.POSITIVE_INFINITY;

  for (const tier of THUMBNAIL_TIERS) {
    if (Math.min(THUMBNAIL_TIER_PX[tier], sourceLongestSide) >= needed) return tier;
  }
  return THUMBNAIL_TIERS[THUMBNAIL_TIERS.length - 1];
}

/** The address of a thumbnail in one size. The image cache goes by the address, so whoever loads one ahead has to build it here too. */
export function thumbnailUrlFor(image: Pick<SharedImage, 'thumbnail_url'>, tier: string): string | null {
  const base = getAbsoluteThumbnailUrl(image.thumbnail_url);
  if (!base) return null;
  const url = new URL(base, window.location.origin);
  url.searchParams.set('size', tier);
  return url.toString();
}

/** What the tiles of one row of the gallery will ask for. */
export function rowThumbnailUrls(images: readonly SharedImage[], rowHeight: number): string[] {
  return images
    .map((image) => thumbnailUrlFor(image, selectThumbnailTier(rowHeight * aspectRatioOf(image), rowHeight, image.width, image.height, window.devicePixelRatio || 1)))
    .filter((url) => url !== null);
}

/** The address of the file itself, which can be many megabytes. */
export function originalUrlFor(image: Pick<SharedImage, 'thumbnail_url'>): string | null {
  const url = thumbnailUrlFor(image, '4x');
  if (!url?.includes('/share/thumbnail/')) return null;
  return url.replace('/share/thumbnail/', '/share/original/').replace(/[?&]size=4x/, '');
}
