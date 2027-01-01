import { useMemo } from 'react';
import { plural } from '@/lib/format';
import { barsFilter, chosenBars, noRange, percentOf, sum, type Area } from '../board-logic';
import { Heatmap } from '../Heatmap';
import { Tile } from '../Tile';
import { ChooseLine } from '../ClearButton';
import { Frame } from '../Frame';
import { PERCENT, valueTicks } from '../range-logic';
import { BOX, type PartProps } from './parts';

/** Width against height of the boxes, as parts of the image. */
export function ExtentTile({ board, filters, onFilterUpdate, className }: PartProps) {
  const { extent, extent_edges: edges, extent_highs: highs } = board;
  const count = highs.length;
  const cells = useMemo(() => {
    const found = Array<number>(count * count).fill(0);
    for (const [width, height, boxes] of extent) found[(count - 1 - height) * count + width] = boxes;
    return found;
  }, [extent, count]);
  const [ticks, lines] = useMemo(() => [valueTicks(edges, PERCENT), valueTicks(edges, PERCENT, { only: [1, 0.5] })], [edges]);
  const scale = { edges, highs };
  const [width, height] = (['box_width', 'box_height'] as const).map((name) => chosenBars(name, edges, filters));
  const chosen: Area | null =
    width || height ? { left: width?.[0] ?? 0, right: width?.[1] ?? count - 1, top: count - 1 - (height?.[1] ?? count - 1), bottom: count - 1 - (height?.[0] ?? 0) } : null;
  const total = sum(cells);
  const inArea = ({ left, right, top, bottom }: Area) => sum(cells.filter((_, cell) => cell % count >= left && cell % count <= right && Math.floor(cell / count) >= top && Math.floor(cell / count) <= bottom));
  // The cells below a fifth of the image on both sides
  const small = sum(extent.map(([w, h, boxes]) => (edges[w + 1] <= 0.2 && edges[h + 1] <= 0.2 ? boxes : 0)));

  return (
    <Tile title="Box width and height" info="As parts of the image. In the lower left corner are small boxes, in the upper right corner those that fill the image." finding={chosen ? `${plural(inArea(chosen), 'box', 'boxes')} chosen` : total === 0 ? 'None in these images' : `${percentOf(small, total)} are below 20% both ways`} className={className}>
      <Frame lines={lines} ticks={ticks} className="h-60">
        <Heatmap
          label="Box width and height"
          columns={count}
          rows={count}
          cells={cells}
          color={BOX}
          hasGaps
          className="absolute inset-0"
          isLogarithmic
          chosen={chosen}
          describe={(area) => {
            const { left, right, top, bottom } = area;
            const part = (edge: number) => Math.round(100 * edge);
            return `Width ${part(edges[left])} to ${part(edges[right + 1])}%, height ${part(edges[count - 1 - bottom])} to ${part(edges[count - top])}% of the image: ${plural(inArea(area), 'box', 'boxes')}`;
          }}
          onChoose={(area) =>
            onFilterUpdate(
              area
                ? { ...barsFilter('box_width', scale, area.left, area.right), ...barsFilter('box_height', scale, count - 1 - area.bottom, count - 1 - area.top) }
                : { ...noRange('box_width'), ...noRange('box_height') }
            )
          }
        />
      </Frame>
      <ChooseLine of="Box width and height" hint="Width across, height up. Drag to filter." isChosen={chosen !== null} onClear={() => onFilterUpdate({ ...noRange('box_width'), ...noRange('box_height') })} />
    </Tile>
  );
}
