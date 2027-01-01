/** What the charts of the analytics panels have in common. */

export const CHART_CONFIG = {
  animationDuration: 500,
  margin: { top: 18, right: 0, left: 0, bottom: 0 },
  tooltipCursorFill: 'color-mix(in srgb, var(--color-brand-500) 10%, transparent)',
  bar: 'var(--brand-edge, var(--color-brand-500))',
  /** While bars are chosen, those that are not. */
  otherBar: 'var(--others)',
  /** The room between two bars, as a share of the room for one. */
  barGap: 0.12,
} as const;
