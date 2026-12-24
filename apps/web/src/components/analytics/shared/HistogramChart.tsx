import { useId } from 'react';
import type { MouseEvent, ReactElement, RefObject } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
  type BarShapeProps,
  type TooltipContentType,
} from 'recharts';

import { BarValueLabel } from './PanelComponents';
import {
  CHART_CONFIG,
  getBarProps,
  getGridProps,
  getTooltipCursorProps,
  getXAxisProps,
  getYAxisProps,
} from './chartConfig';
import type { UseChartMultiSelectResult } from './useChartMultiSelect';
import type { HistogramTheme } from './histogramThemes';

export interface HistogramChartClickHandlers {
  containerRef: RefObject<HTMLDivElement | null>;
  handleContainerClick: (event: MouseEvent<HTMLDivElement>) => void;
}

type ChartMargin = {
  top: number;
  right: number;
  left: number;
  bottom: number;
};

const DEFAULT_OPACITY = {
  default: 0.85,
  selected: 1,
  unselected: 0.25,
};

export interface HistogramChartProps<T> {
  data: T[];
  xKey: keyof T;
  yKey: keyof T;
  tooltip: TooltipContentType;
  multiSelect: UseChartMultiSelectResult<T>;
  chartClick: HistogramChartClickHandlers;
  theme: HistogramTheme<T>;
  xAxisAngled?: boolean;
  prefersReducedMotion?: boolean;
  margin?: ChartMargin;
  showLabels?: boolean;
  labelContent?: ReactElement;
}

export function HistogramChart<T>({
  data,
  xKey,
  yKey,
  tooltip,
  multiSelect,
  chartClick: { containerRef, handleContainerClick },
  theme,
  xAxisAngled = true,
  prefersReducedMotion = false,
  margin = CHART_CONFIG.marginCompact,
  showLabels = true,
  labelContent,
}: HistogramChartProps<T>) {
  const rawId = useId();
  const uniqueId = rawId.replace(/:/g, '');
  const baseGradientId = `histogram-${uniqueId}`;
  const selectedGradientId = `histogram-selected-${uniqueId}`;
  const opacity = theme.opacity ?? DEFAULT_OPACITY;

  const renderSelectionBackground = theme.selectionBackground
    ? (props: BarShapeProps) => {
        const index = props.index;
        const isSelected = multiSelect.selectedIndices.has(index);
        const hasSelection = multiSelect.hasSelection;

        if (!hasSelection) return null;

        return (
          <rect
            x={props.x}
            y={0}
            width={props.width}
            height={props.height + props.y}
            fill={
              isSelected
                ? theme.selectionBackground?.selected
                : theme.selectionBackground?.unselected
            }
          />
        );
      }
    : undefined;

  const resolvedLabel = labelContent ?? <BarValueLabel />;

  return (
    <div
      ref={containerRef}
      onClick={handleContainerClick}
      className="h-full cursor-pointer chart-clickable"
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <BarChart data={data} margin={margin}>
          {theme.gradient && (
            <defs>
              <linearGradient id={baseGradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={theme.gradient.from} stopOpacity={0.8} />
                <stop offset="100%" stopColor={theme.gradient.to} stopOpacity={0.6} />
              </linearGradient>
              <linearGradient id={selectedGradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={theme.gradient.selectedFrom} stopOpacity={1} />
                <stop offset="100%" stopColor={theme.gradient.selectedTo} stopOpacity={1} />
              </linearGradient>
            </defs>
          )}
          <CartesianGrid {...getGridProps()} />
          <XAxis dataKey={String(xKey)} {...getXAxisProps(xAxisAngled)} />
          <YAxis {...getYAxisProps()} />
          <Tooltip content={tooltip} cursor={getTooltipCursorProps()} />
          <Bar
            dataKey={String(yKey)}
            {...getBarProps(!prefersReducedMotion)}
            background={renderSelectionBackground}
          >
            {data.map((entry, index) => {
              const isSelected = multiSelect.selectedIndices.has(index);
              const hasSelection = multiSelect.hasSelection;
              const fill = theme.getFill
                ? theme.getFill(entry, index)
                : theme.gradient
                ? `url(#${isSelected ? selectedGradientId : baseGradientId})`
                : 'var(--color-brand-500)';

              return (
                <Cell
                  key={`cell-${index}`}
                  fill={fill}
                  stroke={isSelected ? theme.selectedStroke : 'none'}
                  strokeWidth={isSelected ? theme.selectedStrokeWidth ?? 3 : 0}
                  opacity={
                    hasSelection
                      ? isSelected
                        ? opacity.selected
                        : opacity.unselected
                      : opacity.default
                  }
                  className={theme.cellClassName}
                />
              );
            })}
            {showLabels && <LabelList dataKey={String(yKey)} content={resolvedLabel} />}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
