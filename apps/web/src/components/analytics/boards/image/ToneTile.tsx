import { useMemo } from 'react';
import type { RangeFields } from '@/lib/explore-filter-contract';
import { plural } from '@/lib/format';
import type { ColorData } from '@/types/explore-boards';
import { chosenBars, edgesOf, noRange, percentOf, type Area, type Axis } from '../board-logic';
import { usePointedImage } from '../pointed-image-context';
import { Ring, Scatter } from '../Scatter';
import { ChooseLine } from '../ClearButton';
import { SCORE, valueTicks } from '../range-logic';
import { Tile } from '../Tile';
import { score, type PartProps } from './parts';
import type { Subject } from './subject';

const WARMTH: Axis = { from: -0.55, to: 0.55, count: 44 };
const LIGHT: Axis = { from: 0, to: 1, count: 40 };
const LINES = valueTicks([0, 1], SCORE, { only: [0.25, 0.5, 0.75] });
const TICKS = [{ at: 0, text: 'blue' }, { at: 0.5, text: 'neutral' }, { at: 1, text: 'red' }];
const toneDots = (points: number[][]) => points.map(([red, green, blue]) => ({ x: red - blue, y: (red + green + blue) / 3, color: `rgb(${[red, green, blue].map((part) => Math.round(255 * part)).join(' ')})`, radius: 4.5 }));

/** Every image or object as a dot in its own colour. */
export function ToneTile({ of, board, all, count, filters, onFilterUpdate }: Omit<PartProps, 'board' | 'all'> & { of: Subject; board: Pick<ColorData, 'colors'>; all?: Pick<ColorData, 'colors'>; /** How many meet all filters. */ count: number }) {
  const [warmName, lightName] = [of.filterOf('warmth'), of.filterOf('brightness')];
  const dots = useMemo(() => toneDots(board.colors.points), [board.colors]);
  const others = useMemo(() => all && toneDots(all.colors.points), [all]);
  const { shown, total } = board.colors;
  const [warmth, light] = [chosenBars(warmName, edgesOf(WARMTH), filters), chosenBars(lightName, edgesOf(LIGHT), filters)];
  // Brightness alone belongs to its own chart
  const chosen = warmth && { left: warmth[0], right: warmth[1], top: light ? LIGHT.count - 1 - light[1] : 0, bottom: light ? LIGHT.count - 1 - light[0] : LIGHT.count - 1 };
  const [x, y] = [edgesOf(WARMTH), edgesOf(LIGHT)];
  const warm = dots.filter((dot) => dot.x > 0).length;

  const ranges = ({ left, right, top, bottom }: Area): RangeFields => {
    const [low, high] = [LIGHT.count - 1 - bottom, LIGHT.count - 1 - top];
    return {
      [`${warmName}_min`]: left > 0 ? x[left] : undefined,
      [`${warmName}_max`]: right < WARMTH.count - 1 ? below(x[right + 1]) : undefined,
      [`${lightName}_min`]: low > 0 ? y[low] : undefined,
      [`${lightName}_max`]: high < LIGHT.count - 1 ? below(y[high + 1]) : undefined,
    };
  };

  return (
    <Tile
      title={`Color of each ${of.one}`}
      info={`Each dot is an ${of.one} in its average color. Blue ${of.many} are on the left, red ones on the right, bright ones at the top. Drag over dots to see them.`}
      finding={chosen ? `${plural(count, of.one, of.many)} chosen` : shown === 0 ? `No measured ${of.one} here` : `${percentOf(warm, shown)} of the ${of.many} are warm`}
      end={shown < total ? `${shown.toLocaleString()} of ${total.toLocaleString()} drawn` : undefined}
      className="@min-[560px]:col-span-6"
    >
      <Scatter
        label={`Color of each ${of.one}`}
        x={WARMTH}
        y={LIGHT}
        dots={dots}
        others={others}
        line={0}
        chosen={chosen}
        describe={({ left, right, top, bottom }) => `Red minus blue ${score(x[left])} to ${score(x[right + 1])}, brightness ${score(y[LIGHT.count - 1 - bottom])} to ${score(y[LIGHT.count - top])}`}
        onChoose={(area) => onFilterUpdate(area ? ranges(area) : { ...noRange(warmName), ...noRange(lightName) })}
        lines={LINES}
        ticks={TICKS}
        className="h-[210px]"
      >
        <ToneMark of={of} />
      </Scatter>
      <ChooseLine of={`color of each ${of.one}`} hint="Brighter is higher. Drag over dots to filter." isChosen={chosen !== null} onClear={() => onFilterUpdate({ ...noRange(warmName), ...noRange(lightName) })} />
    </Tile>
  );
}

/** Around the image under the pointer, or around each of its objects. */
function ToneMark({ of }: { of: Subject }) {
  const pointed = usePointedImage();
  if (!pointed) return null;
  const all = of.one === 'image' ? [pointed.numbers] : pointed.objects;
  return all.map(({ warmth, brightness }, at) => (warmth != null && brightness != null ? <Ring key={at} x={WARMTH} y={LIGHT} at={[warmth, brightness]} /> : null));
}

/** The largest number before an edge, near enough for numbers of this size. */
const below = (edge: number) => edge - 1e-9;
