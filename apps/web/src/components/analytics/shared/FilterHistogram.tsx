import type { PanelProps } from '@/types/analytics';
import type { ExploreFilters } from '@/lib/data-management-client';
import { CustomTooltip } from './ChartTooltip';
import { bucketFinding } from './finding';
import { HistogramChart } from './HistogramChart';
import { ChartArea, Section } from './PanelComponents';
import { SelectionActionBar } from './SelectionActionBar';
import { useChartClick } from './useChartClick';
import { useChartMultiSelect } from './useChartMultiSelect';

interface Bucket {
  bucket: string;
  count: number;
  min: number;
  max: number;
}

interface FilterHistogramProps {
  title: string;
  info?: string;
  /** What the longest bar says, above the chart. */
  finding?: (share: string, bucket: string) => string;
  buckets: Bucket[];
  /** The filter for the images from `min` to `max`. */
  toFilter: (min: number, max: number) => Partial<ExploreFilters>;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}

/** A chart of how many images are in each range. Choosing bars and applying them filters the gallery. */
export function FilterHistogram({ title, info, finding, buckets, toFilter, onFilterUpdate, prefersReducedMotion }: FilterHistogramProps) {
  const multiSelect = useChartMultiSelect(buckets);
  const chartClick = useChartClick(buckets, (_, index) => multiSelect.handleBarClick(index));

  if (buckets.length === 0) return null;

  const found = finding && bucketFinding(buckets, finding);
  const apply = () => {
    const chosen = multiSelect.selectedData;
    onFilterUpdate(toFilter(Math.min(...chosen.map(({ min }) => min)), Math.max(...chosen.map(({ max }) => max))));
    multiSelect.clearSelection();
  };

  return (
    <Section title={title} info={info} action={<SelectionActionBar selectionCount={multiSelect.selectionCount} onApply={apply} onClear={multiSelect.clearSelection} />}>
      {found && <p className="type-finding mb-3 text-gray-900">{found}</p>}
      <ChartArea height={130}>
        <HistogramChart
          data={buckets}
          xKey="bucket"
          yKey="count"
          tooltip={<CustomTooltip />}
          multiSelect={multiSelect}
          chartClick={chartClick}
          prefersReducedMotion={prefersReducedMotion}
        />
      </ChartArea>
    </Section>
  );
}
