import { capital, placeOf } from '../board-logic';
import { Tile } from '../Tile';
import { LabelRows } from './LabelRows';
import { pixels, type PartProps } from './parts';

/** With fewer, the smallest label would often be one that was drawn once. */
const ENOUGH = 5;

/** Of each label the sizes that the middle half and the middle 80 of 100 objects have. */
export function LabelSizeTile({ board, all, filters, onFilterUpdate, className }: PartProps) {
  const { edges } = board.bars.box_size;
  const known = new Map(board.labels.map((label) => [label.id, label]));
  const bySize = board.labels.filter((label) => label.sizes && label.boxes + label.polygons >= ENOUGH).sort((one, other) => one.sizes![2] - other.sizes![2]);
  const at = (size: number) => 100 * placeOf(edges, size);
  return (
    <Tile
      title="Size by label"
      info="The line across is the median, the bar the middle half of the objects, the thin line 80 of 100."
      finding={bySize.length > 1 ? `${capital(bySize[0].name)} is the smallest, ${bySize.at(-1)!.name} the largest` : 'How large each label is'}
      end="median, px"
      className={className}
    >
      <LabelRows
        all={all}
        filters={filters}
        onFilterUpdate={onFilterUpdate}
        row={(label) => {
          const sizes = known.get(label.id)?.sizes;
          return {
            title: sizes ? `${label.name}: half are between ${pixels(sizes[1])} and ${pixels(sizes[3])}, the median is ${pixels(sizes[2])}` : `${label.name}: none in these images`,
            value: sizes ? Math.round(sizes[2]).toLocaleString() : '',
            content: sizes && (
              <>
                <span className="absolute top-1 h-0.5 bg-gray-500" style={{ left: `${at(sizes[0])}%`, width: `${at(sizes[4]) - at(sizes[0])}%` }} />
                <span className="absolute inset-y-0 min-w-0.5 bg-(--ink,var(--color-brand-500))" style={{ left: `${at(sizes[1])}%`, width: `${at(sizes[3]) - at(sizes[1])}%` }} />
                <span className="absolute -inset-y-0.5 -ml-px w-0.5 bg-(--chart-mark)" style={{ left: `${at(sizes[2])}%` }} />
              </>
            ),
          };
        }}
      />
    </Tile>
  );
}
