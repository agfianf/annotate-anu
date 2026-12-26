/** What the charts of the analytics panels have in common. */

export const CHART_CONFIG = {
  axisStyle: { fill: 'var(--text-3, #6B7280)', fontSize: 10 },
  animationDuration: 500,
  margin: { top: 16, right: 0, left: 0, bottom: 0 },
  tooltipCursorFill: 'color-mix(in srgb, var(--color-brand-500) 8%, transparent)',
} as const;

export const CHART_TOOLTIP_CLASSNAME = 'rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-lg';
