import { Button } from '@/components/ui/button';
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
  // Rounded down, so that 100% means every image, and never 0% once there is a start
  const share = data.annotated_images > 0 ? Math.max(1, Math.floor((data.annotated_images / data.total_images) * 100)) : 0;

  return (
    <>
      <section>
        <p className="text-3xl font-semibold tabular-nums text-gray-900">{share}% annotated</p>
        <div className="mt-3 h-1.5 bg-gray-200">
          <div className="h-full bg-brand-500" style={{ width: `${data.coverage_percentage}%` }} />
        </div>
        <div className="mt-3 flex min-h-9 items-center justify-between gap-3">
          <p className="text-sm tabular-nums text-gray-600">
            {data.annotated_images.toLocaleString()} of {data.total_images.toLocaleString()} images
          </p>
          {data.unannotated_images > 0 && (
            <Button variant="outline" size="sm" onClick={() => onFilterUpdate({ is_annotated: false })}>
              Show the other {data.unannotated_images.toLocaleString()}
            </Button>
          )}
        </div>
      </section>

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
