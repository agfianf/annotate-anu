/** Characters at the end of a file name that stay in view: numbered files differ only there. */
export const TAIL_LENGTH = 9;

export const badgeFontSize = (scaleFactor: number) => Math.max(10, Math.round(9.5 * scaleFactor));
export const badgePadding = (scaleFactor: number) => Math.round(5 * scaleFactor);

/** About how wide a badge has to be to show the end of a file name whole. */
export const narrowestName = (scaleFactor: number) => TAIL_LENGTH * 0.6 * badgeFontSize(scaleFactor) + 2 * badgePadding(scaleFactor);
