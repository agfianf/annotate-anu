import { plural } from '@/lib/format';
import type { ImageBoardData } from '@/types/explore-boards';
import { pick } from '../board-logic';
import { Lengths, Rows } from '../Rows';
import { Tile } from '../Tile';

interface CountTileProps {
  title: string;
  info?: string;
  items: ImageBoardData['tags'];
  all: ImageBoardData['tags'];
  name?: (name: string) => string;
  /** From the name of the most common one, or nothing. */
  finding: (most: string | undefined, images: number) => string;
  chosen?: string[];
  onChoose: (ids: string[]) => void;
  className: string;
}

/** Images by name: of a problem or a tag. */
export function CountTile({ title, info, items, all, name = (given) => given, finding, chosen = [], onChoose, className }: CountTileProps) {
  const images = new Map(items.map((item) => [item.id, item.images]));
  const longest = Math.max(...all.map((item) => item.images));
  const most = items.reduce<(typeof items)[number] | undefined>((best, item) => (item.images > (best?.images ?? 0) ? item : best), undefined);
  return (
    <Tile title={title} info={info} finding={finding(most && name(most.name), most?.images ?? 0)} className={className}>
      <Rows
        noun={title.toLowerCase()}
        chosen={chosen}
        onPick={(id, isAdding) => onChoose(pick(chosen, id, isAdding))}
        rows={all.map((item) => {
          const count = images.get(item.id) ?? 0;
          return {
            id: item.id,
            name: name(item.name),
            color: title === 'Tags' ? item.color : undefined,
            title: `${name(item.name)}: ${plural(count, 'image')}`,
            value: count.toLocaleString(),
            content: <Lengths parts={[{ count, color: 'var(--color-brand-500)' }]} all={item.images} most={longest} />,
          };
        })}
      />
    </Tile>
  );
}
