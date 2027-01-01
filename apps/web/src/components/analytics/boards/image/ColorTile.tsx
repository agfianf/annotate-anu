import type { ColorData } from '@/types/explore-boards';
import { isChosen, leftOut, percentOf, sum } from '../board-logic';
import { GUTTER } from '../Frame';
import { BarsFrame, BarsOf, Histogram, Spread, type ChartWords } from '../Histogram';
import { COUNT, SCORE, roughly, valueTicks } from '../range-logic';
import { Switch, Tile } from '../Tile';
import type { PartProps } from './parts';
import type { Subject } from './subject';

const wordsOf = (title: string) => ({ image: { title, measure: SCORE, noun: ['image', 'images'] } as ChartWords, object: { title, measure: SCORE, noun: ['object', 'objects'] } as ChartWords });
const CHANNELS = [
  { name: 'red', color: 'var(--chart-red)', words: wordsOf('Red') },
  { name: 'green', color: 'var(--chart-green)', words: wordsOf('Green') },
  { name: 'blue', color: 'var(--chart-blue)', words: wordsOf('Blue') },
] as const;
const PIXEL_TICKS = valueTicks(Array.from({ length: 33 }, (_, step) => 8 * step), COUNT, { only: [0, 64, 128, 192, 256] }).map(({ at, text }) => ({ at, text: text === '256' ? '255' : text }));
/** A choice needs less height here, because three charts stand together. */
const HEIGHT = 'h-[90px] @min-[1080px]:h-[130px]';

export type Counted = 'each' | 'pixels';

/** Red, green and blue: of each image or object, or of all pixels together. */
export function ColorTile({ of, board, all, count, counts, onCountsChange, filters, onFilterUpdate }: Omit<PartProps, 'board' | 'all'> & { of: Subject; board: ColorData; all: ColorData; /** How many meet all filters. */ count: number; counts: Counted; onCountsChange: (counts: Counted) => void }) {
  const isPixels = counts === 'pixels';
  const { strongest } = board;
  const most = Math.max(...strongest);
  // The three share a scale, or a colour that is spread out would look as common as one that is not
  const peak = Math.max(...(board.pixels?.points ?? []).flat(), Number.EPSILON);
  const finding = most === 0 ? `No measured ${of.one} here` : `${CHANNELS[strongest.indexOf(most)].words.image.title} is the strongest color in ${percentOf(most, sum(strongest))} of the ${of.many}`;

  const hasChoice = CHANNELS.some(({ name }) => isChosen(of.filterOf(name), filters));
  const missing = hasChoice ? undefined : leftOut(count, sum(board.bars.red.counts), [of.one, of.many], 'not measured');

  return (
    <Tile
      title="Red, green and blue"
      info={`Each ${of.one}: how many ${of.many} have this much of a color on average. All pixels: how much of all pixels ${of.one === 'object' ? 'inside the objects' : 'together'} has it, which also shows clipped shadows and lights.`}
      finding={finding}
      missing={missing}
      end={<Switch label="What is counted" value={counts} choices={{ each: `Each ${of.one}`, pixels: 'All pixels' }} onChange={onCountsChange} />}
      className="col-span-full"
    >
      <div className="grid gap-x-8 gap-y-4 @min-[1080px]:grid-cols-3">
        {CHANNELS.map(({ name, words, color }, channel) => {
          const { title } = words.image;
          const { median } = board.bars[name];
          return (
            <div key={name}>
              <p className="mb-2 flex items-baseline justify-between text-xs text-gray-900">
                <span className={GUTTER}>{title}</span>
                {!isPixels && median !== null && <span className="type-figure text-gray-600">median {roughly(median, SCORE)}</span>}
              </p>
              {isPixels ? (
                <>
                  <BarsFrame counts={[]} ticks={PIXEL_TICKS} height={HEIGHT}>
                    {board.pixels?.points[channel] ? (
                      <div role="img" aria-label={`${title} of all pixels, from dark to light`} style={{ '--ink': color } as React.CSSProperties}>
                        <BarsOf counts={board.pixels.points[channel]} most={peak} />
                        {all.pixels && <Spread counts={board.pixels.points[channel]} all={all.pixels.points[channel] ?? []} />}
                      </div>
                    ) : (
                      <p className="absolute inset-x-0 bottom-3 text-xs text-gray-600">{board.pixels ? `No measured ${of.one} here` : 'Loading the pixels'}</p>
                    )}
                  </BarsFrame>
                  {/* As high as the handles and the fields, so that nothing below moves */}
                  <p className={`flex h-14 items-start pt-1 text-xs text-gray-600 ${GUTTER}`}>{channel === 0 && `Only to look at. “Each ${of.one}” can filter.`}</p>
                </>
              ) : (
                <Histogram name={of.filterOf(name)} words={words[of.one as 'image' | 'object']} bars={board.bars[name]} all={all.bars[name]} color={color} height={HEIGHT} filters={filters} onFilterUpdate={onFilterUpdate} />
              )}
            </div>
          );
        })}
      </div>
    </Tile>
  );
}
