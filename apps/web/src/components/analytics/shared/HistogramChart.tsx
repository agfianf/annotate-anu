import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, type TooltipContentType } from 'recharts';
import type { MouseEvent, RefObject } from 'react';
import { CHART_CONFIG } from './chartConfig';
import { shortCount } from './finding';
import type { UseChartMultiSelectResult } from './useChartMultiSelect';

export interface HistogramChartClickHandlers {
  containerRef: RefObject<HTMLDivElement | null>;
  handleContainerClick: (event: MouseEvent<HTMLDivElement>) => void;
}

export interface HistogramChartProps<T> {
  data: T[];
  xKey: keyof T;
  yKey: keyof T;
  tooltip: TooltipContentType;
  multiSelect: UseChartMultiSelectResult<T>;
  chartClick: HistogramChartClickHandlers;
  prefersReducedMotion?: boolean;
}

/** A letter of `type-figure`, in pixels. */
const LETTER = 7.1;

/** The number of a bar, above it. With these a chart needs no scale at its side. */
function BarValue({ x = 0, y = 0, width = 0, value }: { x?: number; y?: number; width?: number; value?: number | string }) {
  const text = value && shortCount(Number(value), width / (1 - CHART_CONFIG.barGap) / LETTER);
  if (!text) return null;
  return (
    <text x={x + width / 2} y={y - 5} textAnchor="middle" fill="currentColor" className="type-figure pointer-events-none text-gray-900">
      {text}
    </text>
  );
}

/** Without the numbers of "Poor (0-0.3)", which the words under the pointer have. */
const shortName = (name: string) => name.replace(/ \(.*\)$/, '');

export function HistogramChart<T>({
  data,
  xKey,
  yKey,
  tooltip,
  multiSelect,
  chartClick: { containerRef, handleContainerClick },
  prefersReducedMotion = false,
}: HistogramChartProps<T>) {
  return (
    <div ref={containerRef} onClick={handleContainerClick} className="chart-clickable h-full cursor-pointer text-gray-600">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={data} margin={CHART_CONFIG.margin} barCategoryGap={`${CHART_CONFIG.barGap * 100}%`}>
          <XAxis dataKey={String(xKey)} tick={{ className: 'type-figure', fill: 'currentColor' }} tickFormatter={shortName} minTickGap={8} axisLine={{ stroke: 'var(--rule)' }} tickLine={false} interval="preserveStartEnd" />
          <Tooltip content={tooltip} cursor={{ fill: CHART_CONFIG.tooltipCursorFill, stroke: 'none' }} />
          <Bar
            dataKey={String(yKey)}
            cursor="pointer"
            activeBar={false}
            // A bar for one image stays in sight beside one for a thousand
            minPointSize={(value) => (value ? 2 : 0)}
            isAnimationActive={!prefersReducedMotion}
            animationDuration={prefersReducedMotion ? 0 : CHART_CONFIG.animationDuration}
            style={{ outline: 'none' }}
          >
            {data.map((_, index) => (
              <Cell key={index} fill={!multiSelect.hasSelection || multiSelect.selectedIndices.has(index) ? CHART_CONFIG.bar : CHART_CONFIG.otherBar} />
            ))}
            <LabelList dataKey={String(yKey)} content={<BarValue />} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
