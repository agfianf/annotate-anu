import { useMemo } from 'react';
import type { IconComponent } from '@/components/ui/icons';
import { useAnalyticsToast } from '@/hooks/useAnalyticsToast';
import type { PanelProps, QualityBucket } from '@/types/analytics';
import type { ExploreFilters } from '@/lib/data-management-client';
import { useChartClick } from '../../shared/useChartClick';
import { useChartMultiSelect } from '../../shared/useChartMultiSelect';
import { SelectionActionBar } from '../../shared/SelectionActionBar';
import { ChartSection } from '../../shared/PanelComponents';
import { HistogramChart } from '../../shared/HistogramChart';
import { HISTOGRAM_THEMES } from '../../shared/histogramThemes';
import { CustomTooltip } from './ChartTooltip';

/** One measure of image quality: how its chart looks and which filter its bars set. */
export interface QualityMetric {
  title: string;
  icon: IconComponent;
  color: keyof typeof HISTOGRAM_THEMES;
  explanation: string;
  scale: string;
  /** As the toast names it: "Filtering by 2 sharpness ranges". */
  noun: string;
  toastIcon: string;
  filter: (min: number, max: number) => Partial<ExploreFilters>;
}

export function QualityHistogram({
  metric,
  buckets,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  metric: QualityMetric;
  buckets: QualityBucket[];
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { showSuccess } = useAnalyticsToast();
  const chartData = useMemo(
    () => buckets.map(({ bucket, count, min, max }) => ({ name: bucket, count, min, max })),
    [buckets]
  );
  const multiSelect = useChartMultiSelect(chartData);
  const chartClick = useChartClick(chartData, (_, index) => multiSelect.handleBarClick(index));

  if (chartData.length === 0) return null;

  const apply = () => {
    const selected = multiSelect.selectedData;
    if (selected.length === 0) return;
    onFilterUpdate(metric.filter(Math.min(...selected.map((d) => d.min)), Math.max(...selected.map((d) => d.max))));
    showSuccess(`Filtering by ${selected.length} ${metric.noun} range${selected.length > 1 ? 's' : ''}`, { icon: metric.toastIcon });
    multiSelect.clearSelection();
  };

  return (
    <ChartSection icon={metric.icon} title={metric.title} hint="Click to filter" color={metric.color} height={180} tooltip={metric.explanation} xAxisHint={metric.scale}>
      <HistogramChart
        data={chartData}
        xKey="name"
        yKey="count"
        tooltip={<CustomTooltip />}
        multiSelect={multiSelect}
        chartClick={chartClick}
        theme={HISTOGRAM_THEMES[metric.color]}
        xAxisAngled={false}
        prefersReducedMotion={prefersReducedMotion}
      />
      <SelectionActionBar
        selectionCount={multiSelect.selectionCount}
        onApply={apply}
        onClear={multiSelect.clearSelection}
        prefersReducedMotion={prefersReducedMotion}
      />
    </ChartSection>
  );
}
