import { plural } from '@/lib/format';
import { heatFinding, percentOf, regionArea, regionFilter } from '../board-logic';
import { Heatmap } from '../Heatmap';
import { Tile } from '../Tile';
import { ChooseLine } from '../ClearButton';
import { KINDS, type Kind, type PartProps } from './parts';

/** How many boxes or polygons lie over each part of the images. */
export function PlaceTile({ kind, board, filters, onFilterUpdate, className }: PartProps & { kind: Kind }) {
  const { color, noun } = KINDS[kind];
  const heat = board[`${kind}_heat`];
  const field = `${kind}_region` as const;
  const title = `Where the ${noun[1]} are`;
  return (
    <Tile title={title} info={`All images are laid over each other. The stronger the color, the more ${noun[1]} cover this place. Drag over an area to see the images with a ${noun[0]} in it.`} finding={filters[field] ? `${plural(board.total, 'image')} with a ${noun[0]} here` : heatFinding(heat)} end={`up to ${Math.max(...heat.cells).toLocaleString()}`} className={className}>
      <Heatmap
        label={title}
        columns={heat.columns}
        rows={heat.rows}
        cells={heat.cells}
        color={color}
        className="h-60"
        chosen={regionArea(filters[field])}
        describe={({ left, top, right, bottom }) =>
          left === right && top === bottom
            ? `${plural(heat.cells[top * heat.columns + left], ...noun)} here`
            : `Images with a ${noun[0]} in this area, ${percentOf(left, heat.columns)} to ${percentOf(right + 1, heat.columns)} from the left and ${percentOf(top, heat.rows)} to ${percentOf(bottom + 1, heat.rows)} from the top`
        }
        onChoose={(area) => onFilterUpdate({ [field]: area ? regionFilter(area) : undefined })}
      />
      <ChooseLine of={title} hint="Drag over an area to filter." isChosen={!!filters[field]} onClear={() => onFilterUpdate({ [field]: undefined })} />
    </Tile>
  );
}
