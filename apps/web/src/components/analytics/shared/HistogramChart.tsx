import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, type TooltipContentType } from 'recharts';
import type { MouseEvent, RefObject } from 'react';
import { CHART_CONFIG } from './chartConfig';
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
  /** Another colour only where it means something, as for the red of a picture. */
  color?: string;
  prefersReducedMotion?: boolean;
}

/** The number of a bar, above it. With these a chart needs no scale at its side. */
function BarValue({ x = 0, y = 0, width = 0, value }: { x?: number; y?: number; width?: number; value?: number | string }) {
  if (!value) return null;
  return (
    <text x={x + width / 2} y={y - 5} textAnchor="middle" className="pointer-events-none" style={{ ...CHART_CONFIG.axisStyle, fontWeight: 500 }}>
      {value.toLocaleString()}
    </text>
  );
}

export function HistogramChart<T>({
  data,
  xKey,
  yKey,
  tooltip,
  multiSelect,
  chartClick: { containerRef, handleContainerClick },
  color = 'var(--color-brand-500)',
  prefersReducedMotion = false,
}: HistogramChartProps<T>) {
  return (
    <div ref={containerRef} onClick={handleContainerClick} className="chart-clickable h-full cursor-pointer">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={data} margin={CHART_CONFIG.margin} barCategoryGap="12%">
          <XAxis dataKey={String(xKey)} tick={CHART_CONFIG.axisStyle} axisLine={{ stroke: 'var(--edge, #e5e7eb)' }} tickLine={false} interval="preserveStartEnd" />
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
              <Cell key={index} fill={color} opacity={!multiSelect.hasSelection || multiSelect.selectedIndices.has(index) ? 1 : 0.3} />
            ))}
            <LabelList dataKey={String(yKey)} content={<BarValue />} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
