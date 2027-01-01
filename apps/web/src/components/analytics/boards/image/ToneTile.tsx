import { useMemo } from 'react';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { ImageBoardData } from '@/types/explore-boards';
import { chosenBars, edgesOf, percentOf, type Area, type Axis } from '../board-logic';
import { usePointedImage } from '../pointed-image-context';
import { Ring, Scatter } from '../Scatter';
import { AxisWords, Tile } from '../Tile';
import { chosenImages, score, type PartProps } from './parts';

const WARMTH: Axis = { from: -0.55, to: 0.55, count: 44 };
const LIGHT: Axis = { from: 0, to: 1, count: 40 };
const toneDots = (points: number[][]) => points.map(([red, green, blue]) => ({ x: red - blue, y: (red + green + blue) / 3, color: `rgb(${[red, green, blue].map((part) => Math.round(255 * part)).join(' ')})`, radius: 4.5 }));

/** Every image as a dot in its own colour. */
export function ToneTile({ board, all, filters, onFilterUpdate }: Omit<PartProps, 'all'> & { all?: ImageBoardData }) {
  const dots = useMemo(() => toneDots(board.colors.points), [board.colors]);
  const others = useMemo(() => all && toneDots(all.colors.points), [all]);
  const { shown, total } = board.colors;
  const [warmth, light] = [chosenOn('warmth', WARMTH, filters), chosenOn('brightness', LIGHT, filters)];
  // Brightness alone belongs to its own chart
  const chosen = warmth && { left: warmth[0], right: warmth[1], top: light ? LIGHT.count - 1 - light[1] : 0, bottom: light ? LIGHT.count - 1 - light[0] : LIGHT.count - 1 };
  const [x, y] = [edgesOf(WARMTH), edgesOf(LIGHT)];
  const warm = dots.filter((dot) => dot.x > 0).length;

  const ranges = ({ left, right, top, bottom }: Area) => {
    const [low, high] = [LIGHT.count - 1 - bottom, LIGHT.count - 1 - top];
    return {
      warmth_min: left > 0 ? x[left] : undefined,
      warmth_max: right < WARMTH.count - 1 ? below(x[right + 1]) : undefined,
      brightness_min: low > 0 ? y[low] : undefined,
      brightness_max: high < LIGHT.count - 1 ? below(y[high + 1]) : undefined,
    };
  };

  return (
    <Tile
      title="Color of each image"
      info="Each dot is an image in its average color. Blue images are on the left, red ones on the right, bright ones at the top. Drag over dots to see these images."
      finding={chosen ? chosenImages(board) : shown === 0 ? 'No image is checked' : `${percentOf(warm, shown)} of the images are warm`}
      end={shown < total ? `${shown.toLocaleString()} of ${total.toLocaleString()} drawn` : undefined}
      className="@min-[560px]:col-span-6 @min-[1080px]:col-span-5"
    >
      <Scatter
        label="Color of each image"
        x={WARMTH}
        y={LIGHT}
        dots={dots}
        others={others}
        line={0}
        chosen={chosen}
        describe={({ left, right, top, bottom }) => `Red minus blue ${score(x[left])} to ${score(x[right + 1])}, brightness ${score(y[LIGHT.count - 1 - bottom])} to ${score(y[LIGHT.count - top])}`}
        onChoose={(area) => onFilterUpdate(area ? ranges(area) : { warmth_min: undefined, warmth_max: undefined, brightness_min: undefined, brightness_max: undefined })}
        className="min-h-64 flex-1"
      >
        <ToneMark />
      </Scatter>
      <AxisWords words={[[0, 'blue'], [0.5, 'neutral'], [1, 'red']]} />
    </Tile>
  );
}

function ToneMark() {
  const numbers = usePointedImage()?.numbers;
  return numbers?.warmth != null && numbers.brightness != null ? <Ring x={WARMTH} y={LIGHT} at={[numbers.warmth, numbers.brightness]} /> : null;
}

/** The largest number before an edge, near enough for numbers of this size. */
const below = (edge: number) => edge - 1e-9;
const chosenOn = (name: 'warmth' | 'brightness', axis: Axis, filters: ImageFilterContract) => chosenBars(name, edgesOf(axis), filters);
