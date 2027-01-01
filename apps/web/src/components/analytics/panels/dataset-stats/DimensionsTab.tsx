import type { PanelProps } from '@/types/analytics';
import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { FilterHistogram } from '../../shared/FilterHistogram';
import { Facts, PanelContainer, Section } from '../../shared/PanelComponents';

/** How large the images are, and in what shape. */
export function DimensionsTab({
  data,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  return (
    <PanelContainer>
      <FilterHistogram
        title="Size"
        info="The longer side of an image. Choose bars to filter the images."
        finding={(share, range) => `${share} images are ${range.replace('px', ' px')}`}
        buckets={data.dimension_histogram ?? []}
        toFilter={(min, max) => ({ width_min: min, width_max: max, height_min: min, height_max: max })}
        onFilterUpdate={onFilterUpdate}
        prefersReducedMotion={prefersReducedMotion}
      />
      <FilterHistogram
        title="Aspect ratio"
        info="Width divided by height. Choose bars to filter the images."
        buckets={data.aspect_ratio_histogram ?? []}
        toFilter={(min, max) => ({ aspect_ratio_min: min, aspect_ratio_max: max })}
        onFilterUpdate={onFilterUpdate}
        prefersReducedMotion={prefersReducedMotion}
      />
      {data.recommended_resize && (
        <Section>
          <Facts rows={[['Recommended resize', `${data.recommended_resize.width} × ${data.recommended_resize.height} px`]]} />
        </Section>
      )}
    </PanelContainer>
  );
}
