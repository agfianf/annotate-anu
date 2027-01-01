import { useState } from 'react';
import { MarkTip } from '@/components/home/parts';
import type { AnnotationAnalysisResponse } from '@/types/analytics';
import { plural } from '@/lib/plural';
import { Section } from '../../shared/PanelComponents';

const FILL = 'bg-brand-500 dark:bg-(--brand-edge)';
const TIP_HEIGHT = 28;
const SCALE = [0.2, 0.4, 0.6, 0.8, 1];

/** Where the annotations sit on the images. */
export function SpatialHeatmap({ data }: { data: AnnotationAnalysisResponse }) {
  const [pointed, setPointed] = useState<{ count: number; x: number; bottom: number } | null>(null);
  const { grid_density: rows, grid_size: size, center_of_mass: middle } = data;

  if (data.total_annotations === 0) return null;

  return (
    <Section title="Annotation positions" info="All images laid on top of each other. The dot is the middle of all annotations.">
      <div className="relative bg-band" onPointerLeave={() => setPointed(null)}>
        <div aria-hidden="true" className="grid aspect-square gap-px" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${size}, minmax(0, 1fr))` }}>
          {rows.flatMap((counts, row) =>
            counts.map((count, column) => (
              <div
                key={`${row}-${column}`}
                className={count > 0 ? FILL : undefined}
                // A cell with a single annotation stays in sight
                style={{ opacity: 0.1 + 0.9 * (count / (data.max_cell_count || 1)) }}
                onPointerEnter={({ currentTarget: cell }) => {
                  const height = cell.parentElement!.clientHeight;
                  setPointed({ count, x: (column + 0.5) / size, bottom: Math.min(height - cell.offsetTop + 4, height - TIP_HEIGHT) });
                }}
              />
            ))
          )}
        </div>
        {middle && <span aria-hidden="true" className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background" style={{ left: `${middle.x * 100}%`, top: `${middle.y * 100}%` }} />}
        {pointed && (
          <MarkTip x={pointed.x} bottom={pointed.bottom}>
            {plural(pointed.count, 'annotation')}
          </MarkTip>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs text-gray-600">
        Few
        <span aria-hidden="true" className="flex gap-px">
          {SCALE.map((opacity) => (
            <span key={opacity} className={`h-2.5 w-4 ${FILL}`} style={{ opacity }} />
          ))}
        </span>
        Many
      </div>
    </Section>
  );
}
