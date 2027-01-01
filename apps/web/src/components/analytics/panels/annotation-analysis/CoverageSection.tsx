import { Button } from '@/components/ui/button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import type { AnnotationAnalysisResponse, PanelProps } from '@/types/analytics';
import { FilterHistogram } from '../../shared/FilterHistogram';
import { Facts, Section } from '../../shared/PanelComponents';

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
  // Rounded down, and never 0% once there is a start
  const share = Math.max(1, Math.floor((data.annotated_images / data.total_images) * 100));

  return (
    <>
      <Section>
        <h3 className="type-finding text-gray-900">
          {data.annotated_images === 0 ? 'No image is annotated yet' : data.unannotated_images === 0 ? 'Every image is annotated' : `${share}% of the images are annotated`}
        </h3>
        <ProgressBar done={data.annotated_images} total={data.total_images} className="mt-4" />
        <div className="mt-2 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="type-figure text-gray-900">
            {data.annotated_images.toLocaleString()} <span className="text-gray-600">/ {data.total_images.toLocaleString()} images</span>
          </p>
          {data.unannotated_images > 0 && (
            <Button variant="outline" size="sm" onClick={() => onFilterUpdate({ is_annotated: false })}>
              Show the other {data.unannotated_images.toLocaleString()}
            </Button>
          )}
        </div>
      </Section>

      {data.total_objects > 0 && (
        <>
          <Section title="Objects">
            <Facts
              rows={[
                ['In all images', data.total_objects],
                ['Average per image', data.avg_objects_per_image.toFixed(1)],
                ['Median per image', data.median_objects_per_image],
              ]}
            />
          </Section>
          <FilterHistogram
            title="Objects per image"
            info="How many images have this many objects. Choose bars to filter the images."
            buckets={data.density_histogram}
            toFilter={(min, max) => ({ object_count_min: min, object_count_max: max })}
            onFilterUpdate={onFilterUpdate}
            prefersReducedMotion={prefersReducedMotion}
          />
          <FilterHistogram
            title="Boxes per image"
            buckets={data.bbox_count_histogram ?? []}
            toFilter={(min, max) => ({ bbox_count_min: min, bbox_count_max: max })}
            onFilterUpdate={onFilterUpdate}
            prefersReducedMotion={prefersReducedMotion}
          />
          <FilterHistogram
            title="Polygons per image"
            buckets={data.polygon_count_histogram ?? []}
            toFilter={(min, max) => ({ polygon_count_min: min, polygon_count_max: max })}
            onFilterUpdate={onFilterUpdate}
            prefersReducedMotion={prefersReducedMotion}
          />
        </>
      )}
    </>
  );
}
