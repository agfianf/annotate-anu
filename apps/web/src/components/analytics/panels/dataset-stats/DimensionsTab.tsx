import { useMemo } from 'react';
import { Ratio, Ruler } from '@/components/ui/icons';
import type { PanelProps } from '@/types/analytics';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useAnalyticsToast } from '@/hooks/useAnalyticsToast';
import { cn } from '@/lib/utils';
import { useChartClick } from '../../shared/useChartClick';
import { useChartMultiSelect } from '../../shared/useChartMultiSelect';
import { SelectionActionBar } from '../../shared/SelectionActionBar';
import { ChartSection } from '../../shared/PanelComponents';
import { HistogramChart } from '../../shared/HistogramChart';
import { HISTOGRAM_THEMES } from '../../shared/histogramThemes';
import { CustomTooltip } from './ChartTooltip';
import { SECTION_CARD_CLASS, TAB_CONTENT_CLASS } from './layout';
import { calculateStats, identifyOutliers } from './stats';

/**
 * Dimensions Tab Content - With interactive histograms
 */
export function DimensionsTab({
  data,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { showSuccess } = useAnalyticsToast();

  // Transform dimension histogram with outlier detection
  const dimensionChartData = useMemo(() => {
    if (!data?.dimension_histogram) return [];
    const counts = data.dimension_histogram.map(b => b.count);
    const outlierIndices = identifyOutliers(counts);
    const { mean } = calculateStats(counts);

    return data.dimension_histogram.map((bucket, index) => ({
      name: bucket.bucket,
      count: bucket.count,
      min: bucket.min,
      max: bucket.max,
      isOutlier: outlierIndices.has(index),
      percentOfMean: mean > 0 ? (bucket.count / mean) * 100 : 0,
    }));
  }, [data]);

  // Transform aspect ratio histogram
  const aspectRatioChartData = useMemo(() => {
    if (!data?.aspect_ratio_histogram) return [];
    const counts = data.aspect_ratio_histogram.map(b => b.count);
    const outlierIndices = identifyOutliers(counts);
    const { mean } = calculateStats(counts);

    return data.aspect_ratio_histogram.map((bucket, index) => ({
      name: bucket.bucket,
      count: bucket.count,
      min: bucket.min,
      max: bucket.max,
      isOutlier: outlierIndices.has(index),
      percentOfMean: mean > 0 ? (bucket.count / mean) * 100 : 0,
    }));
  }, [data]);

  // Multi-select state
  const dimensionMultiSelect = useChartMultiSelect(dimensionChartData);
  const aspectRatioMultiSelect = useChartMultiSelect(aspectRatioChartData);

  // Handlers
  const handleDimensionApplyFilter = () => {
    const selected = dimensionMultiSelect.selectedData;
    if (selected.length === 0) return;
    const minDim = Math.min(...selected.map((d) => d.min));
    const maxDim = Math.max(...selected.map((d) => d.max));
    onFilterUpdate({ width_min: minDim, width_max: maxDim, height_min: minDim, height_max: maxDim });
    showSuccess(`Filtering by ${selected.length} size range${selected.length > 1 ? 's' : ''}`, { icon: '📐' });
    dimensionMultiSelect.clearSelection();
  };

  const handleAspectRatioApplyFilter = () => {
    const selected = aspectRatioMultiSelect.selectedData;
    if (selected.length === 0) return;
    const minRatio = Math.min(...selected.map((d) => d.min));
    const maxRatio = Math.max(...selected.map((d) => d.max));
    onFilterUpdate({ aspect_ratio_min: minRatio, aspect_ratio_max: maxRatio });
    showSuccess(`Filtering by ${selected.length} aspect ratio range${selected.length > 1 ? 's' : ''}`, { icon: '📐' });
    aspectRatioMultiSelect.clearSelection();
  };

  const dimensionChartClick = useChartClick(dimensionChartData, (_, i) => dimensionMultiSelect.handleBarClick(i));
  const aspectRatioChartClick = useChartClick(aspectRatioChartData, (_, i) => aspectRatioMultiSelect.handleBarClick(i));

  return (
    <div className={TAB_CONTENT_CLASS}>
      {/* Compact Dimensions Summary - Single row */}
      <div className={cn(SECTION_CARD_CLASS, 'grid grid-cols-4 gap-1 p-1.5')}>
        <div className="text-center">
          <div className="text-[8px] text-gray-500 uppercase">Width</div>
          <div className="text-xs font-bold text-gray-800">{data.median_width}px</div>
        </div>
        <div className="text-center">
          <div className="text-[8px] text-gray-500 uppercase">Height</div>
          <div className="text-xs font-bold text-gray-800">{data.median_height}px</div>
        </div>
        <div className="text-center">
          <div className="text-[8px] text-gray-500 uppercase">Ratio</div>
          <div className="text-xs font-bold text-gray-800">{data.median_aspect_ratio.toFixed(2)}</div>
        </div>
        <div className="text-center">
          <div className="text-[8px] text-gray-500 uppercase">Variance</div>
          <div className={cn('text-xs font-bold', data.dimension_variance < 0.3 ? 'text-emerald-600' : data.dimension_variance < 0.6 ? 'text-amber-600' : 'text-red-600')}>
            {data.dimension_variance < 0.3 ? 'Low' : data.dimension_variance < 0.6 ? 'Med' : 'High'}
          </div>
        </div>
      </div>

      {/* Dimension Histogram - Taller with horizontal labels */}
      {dimensionChartData.length > 0 && (
        <ChartSection icon={Ruler} title="Size" hint="Click to filter" color="purple" height={200}>
          <HistogramChart
            data={dimensionChartData}
            xKey="name"
            yKey="count"
            tooltip={<CustomTooltip />}
            multiSelect={dimensionMultiSelect}
            chartClick={dimensionChartClick}
            theme={HISTOGRAM_THEMES.purple}
            xAxisAngled={false}
            prefersReducedMotion={prefersReducedMotion}
          />
          <SelectionActionBar
            selectionCount={dimensionMultiSelect.selectionCount}
            onApply={handleDimensionApplyFilter}
            onClear={dimensionMultiSelect.clearSelection}
            prefersReducedMotion={prefersReducedMotion}
          />
        </ChartSection>
      )}

      {/* Aspect Ratio Histogram - Taller with horizontal labels */}
      {aspectRatioChartData.length > 0 && (
        <ChartSection icon={Ratio} title="Aspect Ratio" hint="Click to filter" color="orange" height={200}>
          <HistogramChart
            data={aspectRatioChartData}
            xKey="name"
            yKey="count"
            tooltip={<CustomTooltip />}
            multiSelect={aspectRatioMultiSelect}
            chartClick={aspectRatioChartClick}
            theme={HISTOGRAM_THEMES.orange}
            xAxisAngled={false}
            prefersReducedMotion={prefersReducedMotion}
          />
          <SelectionActionBar
            selectionCount={aspectRatioMultiSelect.selectionCount}
            onApply={handleAspectRatioApplyFilter}
            onClear={aspectRatioMultiSelect.clearSelection}
            prefersReducedMotion={prefersReducedMotion}
          />
        </ChartSection>
      )}

      {/* Recommendation - Compact */}
      {data.recommended_resize && (
        <div className={cn(SECTION_CARD_CLASS, 'flex items-center justify-between p-2')}>
          <span className="text-[10px] text-emerald-600 font-medium">Recommended:</span>
          <span className="text-xs font-bold text-gray-800">{data.recommended_resize.width}×{data.recommended_resize.height}px</span>
        </div>
      )}
    </div>
  );
}
