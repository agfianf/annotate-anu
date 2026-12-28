/** Characters at the end of a file name that stay in view: numbered files differ only there. */
export const TAIL_LENGTH = 9;

export const badgeFontSize = (scaleFactor: number) => Math.max(10, Math.round(9.5 * scaleFactor));
export const badgePadding = (scaleFactor: number) => Math.round(5 * scaleFactor);

/** About how wide a badge has to be to show the end of a file name whole. */
export const narrowestName = (scaleFactor: number) => TAIL_LENGTH * 0.6 * badgeFontSize(scaleFactor) + 2 * badgePadding(scaleFactor);

/** The checkbox of a tile, left of the first line of badges: `left-8`. */
const CHECKBOX_WIDTH = 32;
/** From the badges to the right edge of the tile. */
const EDGE = 4;
/** A lower tile has no second line to give: its tags are there. */
const LOWEST_WITH_TWO_LINES = 140;

/** About how wide a count is with its pill, which takes `around`. Nothing to count, no pill. */
const pillWidth = (count: number, around: number) => (count > 0 ? around + 7 * String(count).length : 0);

interface Tile {
  /** Unknown until the grid has been measured. */
  width?: number;
  height?: number;
  scaleFactor: number;
  labels: number;
  suggestions: number;
  /** Whether the file name or the path is among the badges. */
  hasName: boolean;
}

/**
 * Where the badges of a tile go: beside the checkbox and short of the counts on the right, or below both.
 * On a narrow tile the counts leave a file name two or three characters, which say nothing about the image.
 */
export function placeBadges({ width, height, scaleFactor, labels, suggestions, hasName }: Tile): { isBelow: boolean; right: number } {
  const counts = pillWidth(labels, 20) + pillWidth(suggestions, 28);
  const isBelow = hasName && counts > 0 && !!width && !!height && height >= LOWEST_WITH_TWO_LINES && width - CHECKBOX_WIDTH - counts - EDGE < narrowestName(scaleFactor);
  return { isBelow, right: isBelow ? EDGE : counts + EDGE };
}
