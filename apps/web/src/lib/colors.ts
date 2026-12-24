/**
 * Preset color palette for label annotations
 * Colors are chosen for maximum visual distinction and good contrast on images
 */

export const PRESET_COLORS = [
  '#ef4444', // Red
  '#f97316', // Orange
  '#f59e0b', // Amber
  '#eab308', // Yellow
  '#84cc16', // Lime
  '#22c55e', // Green
  '#10b981', // Emerald
  '#14b8a6', // Teal
  '#06b6d4', // Cyan
  '#0ea5e9', // Sky Blue
  '#3b82f6', // Blue
  '#6366f1', // Indigo
  '#8b5cf6', // Violet
  '#a855f7', // Purple
  '#d946ef', // Fuchsia
  '#ec4899', // Pink
  '#f43f5e', // Rose
  '#64748b', // Slate
  '#78716c', // Stone
  '#a8a29e', // Warm Gray
] as const

/** A tag that has no colour of its own, as the API stores it. */
export const DEFAULT_TAG_COLOR = '#6b7280'

/** File names, sizes and ids on the image tiles of Explore. Hex, because people can pick another one. */
export const DEFAULT_CHIP_COLOR = '#1c1c21'

/**
 * Calculate relative luminance of a hex color (WCAG formula)
 * @param hex - Hex color string (e.g., "#10B981" or "10B981")
 * @returns Luminance value between 0 (darkest) and 1 (lightest)
 */
function getLuminance(hex: string): number {
  // Remove # if present
  const cleanHex = hex.replace('#', '')

  // Parse RGB values
  const r = parseInt(cleanHex.substring(0, 2), 16) / 255
  const g = parseInt(cleanHex.substring(2, 4), 16) / 255
  const b = parseInt(cleanHex.substring(4, 6), 16) / 255

  // Apply sRGB gamma correction
  const [rs, gs, bs] = [r, g, b].map((channel) => {
    return channel <= 0.03928
      ? channel / 12.92
      : Math.pow((channel + 0.055) / 1.055, 2.4)
  })

  // Calculate luminance using WCAG formula
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs
}

const DARK_TEXT = '#030712'

/**
 * Get optimal text color (white or dark) for given background color
 * @param backgroundColor - Hex color string
 * @returns Text color hex string
 */
export function getTextColorForBackground(backgroundColor: string): string {
  const luminance = getLuminance(backgroundColor)

  // Whichever has more contrast (WCAG): at least 4.5 to 1 on nearly every colour.
  const onWhite = 1.05 / (luminance + 0.05)
  const onDark = (luminance + 0.05) / (getLuminance(DARK_TEXT) + 0.05)
  return onWhite >= onDark ? '#FFFFFF' : DARK_TEXT
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

const mix = (color: number[], other: number[], share: number) =>
  `#${color.map((value, i) => Math.round(value * share + other[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`

/**
 * The soft look of a label or tag colour: a pale ground, and dark text of the same hue on it.
 * Every preset reaches 7 to 1. Marks and outlines keep the colour itself.
 */
export function softColors(color: string): { ground: string; text: string } {
  const base = /^#[0-9a-f]{6}$/i.test(color) ? channels(color) : channels(DEFAULT_TAG_COLOR)
  return { ground: mix(base, [255, 255, 255], 0.2), text: mix(base, [14, 14, 24], 0.38) }
}
