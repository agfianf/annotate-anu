import { plural } from '@/lib/format';
import type { NamedCount } from '@/types/explore-boards';
import { pick } from '../board-logic';
import { Lengths, Rows } from '../Rows';
import { Tile } from '../Tile';

interface CountTileProps {
  title: string;
  info?: string;
  items: NamedCount[];
  /** The same for all images of the project. */
  all: NamedCount[];
  name?: (name: string) => string;
  /** From the name of the most common one, or nothing. */
  finding: (most: string | undefined, images: number) => string;
  chosen?: string[];
  onChoose: (ids: string[]) => void;
  /** Only one at a time. */
  isSingle?: boolean;
  className: string;
}

/** Images by name: of a problem, a tag or a file format. */
export function CountTile({ title, info, items, all, name = (given) => given, finding, chosen = [], onChoose, isSingle, className }: CountTileProps) {
  const images = new Map(items.map((item) => [item.id, item.images]));
  const longest = (of: NamedCount[]) => Math.max(...of.map((item) => item.images), 1);
  const [most, mostOfAll] = [longest(items), longest(all)];
  const isPart = all.some((item) => item.images !== (images.get(item.id) ?? 0));
  const common = items.reduce<NamedCount | undefined>((best, item) => (item.images > (best?.images ?? 0) ? item : best), undefined);
  return (
    <Tile title={title} info={info} finding={finding(common && name(common.name), common?.images ?? 0)} className={className}>
      <Rows
        noun={title.toLowerCase()}
        chosen={chosen}
        onPick={(id) => onChoose(isSingle && !chosen.includes(id) ? [id] : pick(chosen, id))}
        onClear={() => onChoose([])}
        rows={all.map((item) => {
          const count = images.get(item.id) ?? 0;
          return {
            id: item.id,
            name: name(item.name),
            color: title === 'Tags' ? item.color : undefined,
            title: `${name(item.name)}: ${plural(count, 'image')}`,
            value: count.toLocaleString(),
            content: <Lengths parts={[{ count, color: 'var(--color-brand-500)' }]} most={most} all={isPart ? { count: item.images, most: mostOfAll } : undefined} />,
          };
        })}
      />
    </Tile>
  );
}
