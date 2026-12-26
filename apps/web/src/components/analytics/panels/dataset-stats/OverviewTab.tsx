import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { Facts, PanelContainer, Section } from '../../shared/PanelComponents';
import { formatFileSize } from './stats';

/** The figures of the images as a whole. */
export function OverviewTab({ data }: { data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']> }) {
  const { file_size_stats: size, tag_distribution: tags } = data;

  return (
    <PanelContainer>
      <Section title="Image size">
        <Facts
          rows={[
            ['Median', `${data.median_width} × ${data.median_height} px`],
            ['Width', `${data.min_width} to ${data.max_width} px`],
            ['Height', `${data.min_height} to ${data.max_height} px`],
            ['Median aspect ratio', data.median_aspect_ratio.toFixed(2)],
          ]}
        />
      </Section>
      <Section title="File size">
        <Facts
          rows={[
            [size.median ? 'Median' : 'Average', formatFileSize(size.median || size.avg)],
            ['Smallest to largest', `${formatFileSize(size.min)} to ${formatFileSize(size.max)}`],
            ['All images', formatFileSize(size.avg * data.total_images)],
          ]}
        />
      </Section>
      {tags.length > 0 && (
        <Section title="Tags">
          <Facts
            rows={[
              ['Different tags', tags.length],
              ['Times used', tags.reduce((sum, { count }) => sum + count, 0)],
            ]}
          />
        </Section>
      )}
    </PanelContainer>
  );
}
