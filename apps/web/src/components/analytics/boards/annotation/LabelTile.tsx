import { plural } from '@/lib/format';
import type { LabelStatistics } from '@/types/explore-boards';
import { capital, percentOf, sum } from '../board-logic';
import { Lengths } from '../Rows';
import { Tile } from '../Tile';
import { LabelRows } from './LabelRows';
import { BOX, POLYGON, type PartProps } from './parts';

export function LabelTile({ board, all, filters, onFilterUpdate, className }: PartProps) {
  const known = new Map(board.labels.map((label) => [label.id, label]));
  const total = sum(board.labels.map((label) => label.boxes + label.polygons));
  const most = board.labels[0];
  const longest = (labels: LabelStatistics[]) => Math.max(...labels.map((label) => label.boxes + label.polygons), 1);
  const [mostHere, mostOfAll] = [longest(board.labels), longest(all.labels)];
  const isPart = total !== sum(all.labels.map((label) => label.boxes + label.polygons));
  return (
    <Tile title="Labels" info="Boxes and polygons of each label." finding={most ? `${capital(most.name)} is ${percentOf(most.boxes + most.polygons, total)} of the objects` : 'No objects in these images'} className={className}>
      <LabelRows
        all={all}
        filters={filters}
        onFilterUpdate={onFilterUpdate}
        row={(label) => {
          const { boxes = 0, polygons = 0, images = 0 } = known.get(label.id) ?? {};
          return {
            title: `${label.name}: ${plural(boxes, 'box', 'boxes')} and ${plural(polygons, 'polygon')} in ${plural(images, 'image')}`,
            value: (boxes + polygons).toLocaleString(),
            content: <Lengths parts={[{ count: boxes, color: BOX }, { count: polygons, color: POLYGON }]} most={mostHere} all={isPart ? { count: label.boxes + label.polygons, most: mostOfAll } : undefined} />,
          };
        }}
      />
    </Tile>
  );
}
