import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { Bars, ImageBoardData } from '@/types/explore-boards';
import { chosenBars } from '../board-logic';

type OwnFilters = Pick<ImageFilterContract, 'width_min' | 'width_max' | 'height_min' | 'height_max'>;
interface Side {
  value: string;
  of?: string;
  title?: string;
}

/** The smallest and the largest width and height of the images in view. The sizes come without their own filters, so these are applied here. */
export function sidesOf({ sizes, bars }: Pick<ImageBoardData, 'sizes' | 'bars'>, filters: OwnFilters): { width: Side; height: Side } {
  const { width_min = 0, width_max = Infinity, height_min = 0, height_max = Infinity } = filters;
  const seen = sizes.points.filter(([width, height]) => width >= width_min && width <= width_max && height >= height_min && height <= height_max);
  const side = (at: 0 | 1, name: 'width' | 'height'): Side => {
    if (seen.length === 0) return { value: 'unknown' };
    // With very many sizes only the most common ones are there, so the bars say it, as near as they can
    if (sizes.shown < sizes.total) return roughly(name, bars[name], filters);
    const values = seen.map((size) => size[at]);
    return say(Math.min(...values), Math.max(...values));
  };
  return { width: side(0, 'width'), height: side(1, 'height') };
}

const say = (least: number, most: number): Side => ({ value: least === most ? least.toLocaleString() : `${least.toLocaleString()} – ${most.toLocaleString()}`, of: 'px' });

function roughly(name: 'width' | 'height', { edges, highs, counts }: Bars, filters: OwnFilters): Side {
  const [first, last] = chosenBars(name, edges, filters) ?? [0, counts.length - 1];
  const used = counts.flatMap((count, bar) => (count > 0 && bar >= first && bar <= last ? [bar] : []));
  return used.length === 0 ? { value: 'unknown' } : { ...say(edges[used[0]], highs[used.at(-1)!]), title: 'To the nearest bar of its chart' };
}
