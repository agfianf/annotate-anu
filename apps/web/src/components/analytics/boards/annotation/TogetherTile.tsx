import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import { capital, shade, strengthOf } from '../board-logic';
import { Tile } from '../Tile';
import type { PartProps } from './parts';

/** How many images have both of two labels. */
export function TogetherTile({ board, all, filters, onFilterUpdate, className }: PartProps) {
  const known = new Map(all.labels.map((label) => [label.id, label.name]));
  const { pairs } = board.together;
  const names = board.together.labels.map((id) => ({ id, name: known.get(id) ?? '' }));
  const counts = new Map(pairs.map(([one, other, images]) => [`${one},${other}`, images]));
  const most = pairs.reduce<(typeof pairs)[number] | undefined>((best, pair) => (pair[2] > (best?.[2] ?? 0) ? pair : best), undefined);
  const chosen = [...(filters.labels_together ?? [])].sort().join();
  return (
    <Tile title="Labels together" info="Images that have both labels, for the ten most common labels." finding={most ? `${capital(names[most[0]].name)} and ${names[most[1]].name} are together most often` : 'No two of these labels are together'} className={className}>
      <div className="grid items-center gap-px" style={{ gridTemplateColumns: `minmax(4rem, 7rem) repeat(${Math.max(names.length - 1, 1)}, minmax(0, 1fr))` }}>
        {names.map((row, y) => (
          <div key={row.id} className="contents">
            <span className="truncate pr-2 text-xs text-gray-900">{row.name}</span>
            {names.slice(0, -1).map((column, x) => {
              if (x > y) return <span key={column.id} />;
              if (x === y) return <span key={column.id} aria-hidden="true" className="self-end truncate pl-0.5 text-xs text-gray-600">{column.name}</span>;
              const images = counts.get(`${x},${y}`) ?? 0;
              const isOn = chosen === [row.id, column.id].sort().join();
              const say = `${capital(column.name)} with ${row.name}: ${plural(images, 'image')}`;
              const strength = strengthOf(images, most?.[2] ?? 1);
              return (
                <button
                  key={column.id}
                  type="button"
                  aria-pressed={isOn}
                  aria-label={say}
                  title={say}
                  onClick={() => onFilterUpdate({ labels_together: isOn ? undefined : [column.id, row.id] })}
                  className={cn('type-figure h-8 w-full overflow-hidden focus-visible:-outline-offset-2', strength > 55 ? 'text-white' : 'text-gray-900', isOn && 'outline-2 -outline-offset-2 outline-(--chart-mark)')}
                  style={{ background: shade('var(--color-brand-500)', strength) }}
                >
                  {images > 0 && <span className="hidden @min-[560px]:inline">{images.toLocaleString(undefined, { notation: 'compact' })}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </Tile>
  );
}
