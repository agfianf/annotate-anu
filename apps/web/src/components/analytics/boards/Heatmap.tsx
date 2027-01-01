import { memo, type CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import type { Area } from './board-logic';
import { Plot } from './Plot';

interface HeatmapProps {
  label: string;
  columns: number;
  rows: number;
  /** Row by row from the upper left. */
  cells: number[];
  chosen: Area | null;
  describe: (area: Area) => string;
  onChoose: (area: Area | null) => void;
  color: string;
  /** With lines between the cells, for a grid of few cells. */
  hasGaps?: boolean;
  /** For numbers that differ a lot: what is rare stays visible. */
  isLogarithmic?: boolean;
  className?: string;
}

export function Heatmap({ label, columns, rows, cells, chosen, describe, onChoose, color, hasGaps, isLogarithmic, className }: HeatmapProps) {
  return (
    <Plot label={label} columns={columns} rows={rows} chosen={chosen} describe={describe} onChoose={onChoose} className={cn('w-full', className)} style={{ '--ink': color } as CSSProperties}>
      <Cells columns={columns} cells={cells} hasGaps={hasGaps} isLogarithmic={isLogarithmic} />
    </Plot>
  );
}

const Cells = memo(function Cells({ columns, cells, hasGaps, isLogarithmic }: Pick<HeatmapProps, 'columns' | 'cells' | 'hasGaps' | 'isLogarithmic'>) {
  const most = Math.max(...cells, 1);
  const strength = (count: number) => (isLogarithmic ? Math.log1p(count) / Math.log1p(most) : (count / most) ** 0.8);
  return (
    <div aria-hidden="true" className={cn('absolute inset-0 grid', hasGaps && 'gap-px')} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
      {cells.map((count, cell) => (
        // One in a place that is otherwise empty still has to be seen
        <span key={cell} style={{ background: count === 0 ? 'var(--band)' : `color-mix(in srgb, var(--ink) ${Math.round(8 + 92 * strength(count))}%, var(--band))` }} />
      ))}
    </div>
  );
});
