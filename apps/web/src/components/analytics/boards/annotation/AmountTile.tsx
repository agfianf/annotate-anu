import { plural } from '@/lib/format';
import { countChosen } from '../board-logic';
import { Histogram, type ChartWords } from '../Histogram';
import { AxisWords, Tile } from '../Tile';
import type { PartProps } from './parts';

const OBJECTS: ChartWords = { title: 'Objects in an image', info: 'Boxes and polygons together. It counts all of them, whatever the other filters ask of one.', format: (count) => count.toLocaleString() };

/** Images by how many objects they have. */
export function AmountTile({ board, all, className, ...shared }: PartProps) {
  const bars = board.bars.object_count;
  const inChoice = countChosen('object_count', bars, shared.filters);
  const empty = bars.counts[0];
  return (
    <Tile title={OBJECTS.title} info={OBJECTS.info} finding={inChoice !== null ? `${plural(inChoice, 'image')} chosen` : empty === 0 ? 'Every image has an object' : `${plural(empty, 'image')} ${empty === 1 ? 'has' : 'have'} no object`} end={inChoice === null && bars.median !== null && `median ${bars.median}`} className={className}>
      <Histogram name="object_count" words={OBJECTS} bars={bars} all={all.bars.object_count} isWhole className="min-h-36" {...shared} />
      <AxisWords words={[[0, '0'], [10.5 / 31, '10'], [20.5 / 31, '20'], [1, '30+']]} />
    </Tile>
  );
}
