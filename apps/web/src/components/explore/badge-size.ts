/** Characters at the end of a file name that stay in view: numbered files differ only there. */
export const TAIL_LENGTH = 9;

/** About how wide a badge has to be to show the end of a file name whole. */
const NARROWEST_NAME = TAIL_LENGTH * 6 + 12;
/** The checkbox of a tile, left of the first line of badges. */
export const CHECKBOX_WIDTH = 28;
/** From the badges to the right edge of the tile. */
const EDGE = 4;
/** A lower tile has no second line to give: its tags are there. */
const LOWEST_WITH_TWO_LINES = 140;

/** How many annotations an image has, and how many of them met the filters when those ask for something in an annotation. A narrow tile has no room for the word between them. */
export function countWords(labels: number, matches: number | null, width: number): string {
  if (matches === null) return String(labels);
  const words = `${matches} of ${labels}`;
  return CHECKBOX_WIDTH + countWidth(labels, 14, words) + EDGE <= width ? words : `${matches}/${labels}`;
}

/** About how wide a count is with its ground, which takes `around`. Nothing to count, nothing to show. */
const countWidth = (count: number, around: number, words = String(count)) => (count > 0 ? around + 7 * words.length : 0);

interface Tile {
  width: number;
  height: number;
  labels: number;
  /** How many of them met the filters, or null when the filters are about something else. */
  matches: number | null;
  suggestions: number;
  /** Whether the image has a verdict, which stands beside the counts. */
  hasVerdict: boolean;
  /** Whether the file name or the path is among the badges. */
  hasName: boolean;
}

/**
 * Where the badges of a tile go: beside the checkbox and short of the counts on the right, or below both.
 * On a narrow tile the checkbox and the counts leave a file name a few characters, which say nothing about the image.
 */
export function placeBadges({ width, height, labels, matches, suggestions, hasVerdict, hasName }: Tile): { isBelow: boolean; right: number } {
  const counts = countWidth(labels, 14, countWords(labels, matches, width)) + countWidth(suggestions, 28) + (hasVerdict ? 20 : 0);
  const isBelow = hasName && height >= LOWEST_WITH_TWO_LINES && width - CHECKBOX_WIDTH - counts - EDGE < NARROWEST_NAME;
  return { isBelow, right: isBelow ? EDGE : counts + EDGE };
}
