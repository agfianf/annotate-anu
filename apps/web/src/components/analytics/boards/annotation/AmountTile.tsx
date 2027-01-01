import { plural } from '@/lib/format';
import { isChosen } from '../board-logic';
import { Histogram, type ChartWords } from '../Histogram';
import { COUNT } from '../range-logic';
import { Tile } from '../Tile';
import type { PartProps } from './parts';

const OBJECTS: ChartWords = { title: 'Objects in an image', info: 'Boxes and polygons together. It counts all of them, whatever the other filters ask of one.', measure: COUNT, only: [0, 10, 20, 30], isOpen: true };

/** Images by how many objects they have. */
export function AmountTile({ board, all, className, ...shared }: PartProps) {
  const bars = board.bars.object_count;
  const hasChoice = isChosen('object_count', shared.filters);
  const empty = bars.counts[0];
  return (
    <Tile title={OBJECTS.title} info={OBJECTS.info} finding={hasChoice ? `${plural(board.total, 'image')} chosen` : empty === 0 ? 'Every image has an object' : `${plural(empty, 'image')} ${empty === 1 ? 'has' : 'have'} no object`} end={!hasChoice && bars.median !== null && `median ${bars.median}`} className={className}>
      <Histogram name="object_count" words={OBJECTS} bars={bars} all={all.bars.object_count} {...shared} />
    </Tile>
  );
}
