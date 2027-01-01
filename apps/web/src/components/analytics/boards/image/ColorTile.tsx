import { chosenBars, percentOf, sum } from '../board-logic';
import { BarsOf, Histogram } from '../Histogram';
import { AxisWords, Switch, Tile } from '../Tile';
import { score, type PartProps } from './parts';

const CHANNELS = [
  { name: 'red', title: 'Red', color: 'var(--chart-red)' },
  { name: 'green', title: 'Green', color: 'var(--chart-green)' },
  { name: 'blue', title: 'Blue', color: 'var(--chart-blue)' },
] as const;

export type Counted = 'images' | 'pixels';

/** Red, green and blue below each other: of each image, or of all pixels together. */
export function ColorTile({ board, all, counts, onCountsChange, filters, onFilterUpdate }: PartProps & { counts: Counted; onCountsChange: (counts: Counted) => void }) {
  const isPixels = counts === 'pixels';
  const { strongest } = board;
  const most = Math.max(...strongest);
  // The three share a scale, or a colour that is spread out would look as common as one that is not
  const peak = Math.max(...[...(board.pixels?.points ?? []), ...(all.pixels?.points ?? [])].flat(), Number.EPSILON);
  const finding = most === 0 ? 'No image is checked' : `${CHANNELS[strongest.indexOf(most)].title} is the strongest color in ${percentOf(most, sum(strongest))} of the images`;

  return (
    <Tile
      title="Red, green and blue"
      info="Each image: how many images have this much of a color on average. All pixels: how much of all pixels together has it, which also shows clipped shadows and lights."
      finding={finding}
      end={<Switch label="What is counted" value={counts} choices={{ images: 'Each image', pixels: 'All pixels' }} onChange={onCountsChange} />}
      className="@min-[560px]:col-span-6 @min-[1080px]:col-span-7"
    >
      <div className="grid flex-1 grid-cols-[3rem_minmax(0,1fr)_2.5rem] gap-x-3 gap-y-2.5">
        {CHANNELS.map(({ name, title, color }, channel) => {
          const median = chosenBars(name, board.bars[name].edges, filters) ? null : board.bars[name].median;
          return (
            <div key={name} className="contents">
              <span className="self-end text-xs text-gray-900">{title}</span>
              {isPixels ? (
                board.pixels?.points[channel] ? (
                  <div role="img" aria-label={`${title} of all pixels, from dark to light`} className="relative min-h-20" style={{ '--ink': color } as React.CSSProperties}>
                    <BarsOf counts={board.pixels.points[channel].map((part) => part / peak)} all={[...(all.pixels?.points[channel] ?? []).map((part) => part / peak), 1].slice(0, 32)} />
                  </div>
                ) : (
                  <p className="flex min-h-20 items-center text-xs text-gray-600">{board.pixels ? 'Not measured yet. Check the images to see it.' : 'Loading the pixels'}</p>
                )
              ) : (
                <Histogram name={name} words={{ title, format: score }} bars={board.bars[name]} all={all.bars[name]} color={color} className="min-h-20" filters={filters} onFilterUpdate={onFilterUpdate} />
              )}
              <span className="type-figure self-end text-right text-gray-600">{!isPixels && median !== null && score(median)}</span>
            </div>
          );
        })}
        <span />
        <AxisWords words={isPixels ? [[0, '0'], [0.5, '128'], [1, '255']] : [[0, '0'], [0.5, '0.5'], [1, '1']]} />
        <span className="type-figure mt-1.5 text-right text-gray-600">{!isPixels && 'median'}</span>
      </div>
    </Tile>
  );
}
