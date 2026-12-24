import { useCallback } from 'react';
import type { TooltipContentProps } from 'recharts';
import { AlertCircle, BarChart3, CheckCircle2, Hexagon, Square, Tag, Target } from '@/components/ui/icons';
import { useAnalyticsToast } from '@/hooks/useAnalyticsToast';
import type { AnnotationAnalysisResponse, DensityBucket, PanelProps } from '@/types/analytics';
import { StatsGrid3, StatCard, ChartSection, InfoBox, Legend, LegendItem } from '../../shared/PanelComponents';
import { useChartClick } from '../../shared/useChartClick';
import { useChartMultiSelect } from '../../shared/useChartMultiSelect';
import { SelectionActionBar } from '../../shared/SelectionActionBar';
import { CHART_TOOLTIP_CLASSNAME } from '../../shared/chartConfig';
import { HistogramChart } from '../../shared/HistogramChart';
import { HISTOGRAM_THEMES, type HistogramTheme } from '../../shared/histogramThemes';

/**
 * Metric explanations for tooltip (?) icons
 */
const METRIC_EXPLANATIONS = {
  bbox_count: 'Distribution of bounding box (detection) annotations per image. Shows how many bbox objects each image contains.',
  polygon_count: 'Distribution of polygon (segmentation) annotations per image. Shows how many polygon objects each image contains.',
};

const XAXIS_HINTS = {
  bbox_count: 'Number of bbox annotations per image',
  polygon_count: 'Number of polygon annotations per image',
};

/**
 * Compact tooltip for coverage charts
 */
const CoverageTooltip = ({ active, payload }: Partial<TooltipContentProps>) => {
  if (!active || !payload || payload.length === 0) return null;
  const data = payload[0].payload as DensityBucket;

  return (
    <div className={CHART_TOOLTIP_CLASSNAME}>
      <p className="font-semibold text-gray-800">{data.bucket}</p>
      <p className="text-gray-600">{data.count} image{data.count !== 1 ? 's' : ''}</p>
    </div>
  );
};

/**
 * Tooltip for BBox count chart
 */
const BboxCountTooltip = ({ active, payload }: Partial<TooltipContentProps>) => {
  if (!active || !payload || payload.length === 0) return null;
  const data = payload[0].payload as DensityBucket;

  return (
    <div className={CHART_TOOLTIP_CLASSNAME}>
      <p className="font-semibold text-gray-800">{data.bucket} bbox{data.bucket !== '1' && data.bucket !== '0' ? 'es' : ''}</p>
      <p className="text-gray-600">{data.count} image{data.count !== 1 ? 's' : ''}</p>
    </div>
  );
};

/**
 * Tooltip for Polygon count chart
 */
const PolygonCountTooltip = ({ active, payload }: Partial<TooltipContentProps>) => {
  if (!active || !payload || payload.length === 0) return null;
  const data = payload[0].payload as DensityBucket;

  return (
    <div className={CHART_TOOLTIP_CLASSNAME}>
      <p className="font-semibold text-gray-800">{data.bucket} polygon{data.bucket !== '1' && data.bucket !== '0' ? 's' : ''}</p>
      <p className="text-gray-600">{data.count} image{data.count !== 1 ? 's' : ''}</p>
    </div>
  );
};

/**
 * Get color for density bucket (Roboflow-style)
 * Buckets: 0, 1, 2-5, 6-10, 11-20, 21+
 */
function getDensityColor(bucket: string): string {
  if (bucket === '0') return '#EF4444';          // Red - no annotations
  if (bucket === '1') return '#F59E0B';          // Orange - single annotation
  if (bucket === '2-5') return '#84CC16';        // Lime - few annotations
  if (bucket === '6-10') return '#10B981';       // Emerald - moderate
  if (bucket === '11-20') return '#06B6D4';      // Cyan - many
  if (bucket === '21+') return '#8B5CF6';        // Purple - very many
  return '#10B981';                               // Default emerald
}

const densityHistogramTheme: HistogramTheme<DensityBucket> = {
  ...HISTOGRAM_THEMES.emerald,
  getFill: (entry) => getDensityColor(entry.bucket),
  cellClassName: 'transition-opacity hover:opacity-100',
};

/** How many images have annotations, and how many objects each one has. */
export function CoverageSection({
  data,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: AnnotationAnalysisResponse;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { showSuccess } = useAnalyticsToast();

  // Multi-select state for object count histogram
  const densityMultiSelect = useChartMultiSelect(data.density_histogram);

  // Multi-select states for bbox and polygon count histograms
  const bboxMultiSelect = useChartMultiSelect(data.bbox_count_histogram);
  const polygonMultiSelect = useChartMultiSelect(data.polygon_count_histogram);

  const handleUnannotatedClick = () => {
    onFilterUpdate({ is_annotated: false });
    showSuccess('Filtering to unannotated images', { icon: '⚠️' });
  };

  /**
   * Apply object count multi-select filter
   */
  const handleApplyDensityFilter = () => {
    const selected = densityMultiSelect.selectedData;

    if (selected.length === 0) {
      return;
    }

    // Combine all selected ranges into a single min/max
    const minCount = Math.min(...selected.map((d) => d.min));
    const maxCount = Math.max(...selected.map((d) => d.max));

    onFilterUpdate({
      object_count_min: minCount,
      object_count_max: maxCount,
    });

    showSuccess(
      `Filtering by ${selected.length} object count range${selected.length > 1 ? 's' : ''}`,
      { icon: '📊' }
    );
    densityMultiSelect.clearSelection();
  };

  /**
   * Apply bbox count multi-select filter
   */
  const handleApplyBboxCountFilter = useCallback(() => {
    const selected = bboxMultiSelect.selectedData;

    if (selected.length === 0) {
      return;
    }

    const minCount = Math.min(...selected.map((d) => d.min));
    const maxCount = Math.max(...selected.map((d) => d.max));

    onFilterUpdate({
      bbox_count_min: minCount,
      bbox_count_max: maxCount,
    });

    showSuccess(
      `Filtering by ${selected.length} bbox count range${selected.length > 1 ? 's' : ''}`,
      { icon: '📦' }
    );
    bboxMultiSelect.clearSelection();
  }, [bboxMultiSelect, onFilterUpdate, showSuccess]);

  /**
   * Apply polygon count multi-select filter
   */
  const handleApplyPolygonCountFilter = useCallback(() => {
    const selected = polygonMultiSelect.selectedData;

    if (selected.length === 0) {
      return;
    }

    const minCount = Math.min(...selected.map((d) => d.min));
    const maxCount = Math.max(...selected.map((d) => d.max));

    onFilterUpdate({
      polygon_count_min: minCount,
      polygon_count_max: maxCount,
    });

    showSuccess(
      `Filtering by ${selected.length} polygon count range${selected.length > 1 ? 's' : ''}`,
      { icon: '🔷' }
    );
    polygonMultiSelect.clearSelection();
  }, [polygonMultiSelect, onFilterUpdate, showSuccess]);

  const densityChartClick = useChartClick(data.density_histogram, (_, index) => densityMultiSelect.handleBarClick(index));

  // Chart click handlers for bbox and polygon histograms
  const bboxChartClick = useChartClick(
    data?.bbox_count_histogram ?? [],
    (_, index) => bboxMultiSelect.handleBarClick(index)
  );

  const polygonChartClick = useChartClick(
    data?.polygon_count_histogram ?? [],
    (_, index) => polygonMultiSelect.handleBarClick(index)
  );

  const coveragePercentage = data.coverage_percentage;
  const isHealthy = coveragePercentage >= 80;
  const isModerate = coveragePercentage >= 50 && coveragePercentage < 80;

  // Safely access fields with defaults
  const totalObjects = data.total_objects ?? 0;
  const avgObjects = data.avg_objects_per_image ?? 0;
  const medianObjects = data.median_objects_per_image ?? 0;

  return (
    <div className="space-y-3">
      {/* Image Coverage Stats */}
      <StatsGrid3>
        <StatCard
          icon={CheckCircle2}
          label="Total"
          value={data.total_images}
          color="blue"
        />
        <StatCard
          icon={CheckCircle2}
          label="Annotated"
          value={data.annotated_images}
          subtitle={`${coveragePercentage.toFixed(1)}%`}
          color="emerald"
        />
        <StatCard
          icon={AlertCircle}
          label="Missing"
          value={data.unannotated_images}
          subtitle="Click to filter"
          color="red"
          onClick={handleUnannotatedClick}
        />
      </StatsGrid3>

      {/* Object Statistics */}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-gradient-to-br from-purple-50 to-purple-100/50 rounded-lg px-3 py-2 border border-purple-200/50">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="w-3 h-3 text-purple-600" />
            <span className="text-xs text-purple-700 font-medium">Total Objects</span>
          </div>
          <p className="text-lg font-bold text-purple-900 mt-0.5">{totalObjects.toLocaleString()}</p>
        </div>
        <div className="bg-gradient-to-br from-cyan-50 to-cyan-100/50 rounded-lg px-3 py-2 border border-cyan-200/50">
          <div className="flex items-center gap-1.5">
            <Target className="w-3 h-3 text-cyan-600" />
            <span className="text-xs text-cyan-700 font-medium">Avg/Image</span>
          </div>
          <p className="text-lg font-bold text-cyan-900 mt-0.5">{avgObjects.toFixed(1)}</p>
        </div>
        <div className="bg-gradient-to-br from-amber-50 to-amber-100/50 rounded-lg px-3 py-2 border border-amber-200/50">
          <div className="flex items-center gap-1.5">
            <Target className="w-3 h-3 text-amber-600" />
            <span className="text-xs text-amber-700 font-medium">Median</span>
          </div>
          <p className="text-lg font-bold text-amber-900 mt-0.5">{medianObjects}</p>
        </div>
      </div>

      {/* Density Histogram - Objects per Image */}
      <ChartSection
        icon={Tag}
        title="Objects per Image"
        hint="Click bar to select, Cmd/Ctrl+Click for multi-select"
        height={160}
      >
        <HistogramChart
          data={data.density_histogram}
          xKey="bucket"
          yKey="count"
          tooltip={<CoverageTooltip />}
          multiSelect={densityMultiSelect}
          chartClick={densityChartClick}
          theme={densityHistogramTheme}
          xAxisAngled={false}
          prefersReducedMotion={prefersReducedMotion}
        />

        <SelectionActionBar
          selectionCount={densityMultiSelect.selectionCount}
          onApply={handleApplyDensityFilter}
          onClear={densityMultiSelect.clearSelection}
          prefersReducedMotion={prefersReducedMotion}
        />
      </ChartSection>

      {/* Density Legend */}
      <Legend>
        <LegendItem color="#EF4444" label="0" />
        <LegendItem color="#F59E0B" label="1" />
        <LegendItem color="#84CC16" label="2-5" />
        <LegendItem color="#10B981" label="6-10" />
        <LegendItem color="#06B6D4" label="11-20" />
        <LegendItem color="#8B5CF6" label="21+" />
      </Legend>

      {/* BBox Count Distribution */}
      {data.bbox_count_histogram && data.bbox_count_histogram.length > 0 && (
        <ChartSection
          icon={Square}
          title="BBox Objects per Image"
          hint="Click bar to select, Cmd/Ctrl+Click for multi-select"
          height={160}
          tooltip={METRIC_EXPLANATIONS.bbox_count}
          xAxisHint={XAXIS_HINTS.bbox_count}
        >
          <HistogramChart
            data={data.bbox_count_histogram}
            xKey="bucket"
            yKey="count"
            tooltip={<BboxCountTooltip />}
            multiSelect={bboxMultiSelect}
            chartClick={bboxChartClick}
            theme={HISTOGRAM_THEMES.orange}
            xAxisAngled={false}
            prefersReducedMotion={prefersReducedMotion}
          />

          <SelectionActionBar
            selectionCount={bboxMultiSelect.selectionCount}
            onApply={handleApplyBboxCountFilter}
            onClear={bboxMultiSelect.clearSelection}
            prefersReducedMotion={prefersReducedMotion}
          />
        </ChartSection>
      )}

      {/* Polygon Count Distribution */}
      {data.polygon_count_histogram && data.polygon_count_histogram.length > 0 && (
        <ChartSection
          icon={Hexagon}
          title="Polygon Objects per Image"
          hint="Click bar to select, Cmd/Ctrl+Click for multi-select"
          height={160}
          tooltip={METRIC_EXPLANATIONS.polygon_count}
          xAxisHint={XAXIS_HINTS.polygon_count}
        >
          <HistogramChart
            data={data.polygon_count_histogram}
            xKey="bucket"
            yKey="count"
            tooltip={<PolygonCountTooltip />}
            multiSelect={polygonMultiSelect}
            chartClick={polygonChartClick}
            theme={HISTOGRAM_THEMES.purple}
            xAxisAngled={false}
            prefersReducedMotion={prefersReducedMotion}
          />

          <SelectionActionBar
            selectionCount={polygonMultiSelect.selectionCount}
            onApply={handleApplyPolygonCountFilter}
            onClear={polygonMultiSelect.clearSelection}
            prefersReducedMotion={prefersReducedMotion}
          />
        </ChartSection>
      )}

      {/* Coverage Recommendation */}
      <InfoBox type={isHealthy ? 'success' : isModerate ? 'warning' : 'error'}>
        {isHealthy
          ? `✅ ${coveragePercentage.toFixed(1)}% coverage - well labeled!`
          : isModerate
          ? `⚠️ ${coveragePercentage.toFixed(1)}% coverage - consider labeling more`
          : `❌ ${coveragePercentage.toFixed(1)}% coverage - aim for 80%+`}
      </InfoBox>
    </div>
  );
}
