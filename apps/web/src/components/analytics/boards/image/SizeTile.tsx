import { useMemo } from 'react';
import { plural } from '@/lib/format';
import { leftOut, noRange, onAxis, percentOf, pixelAxis, pixelRange, sum, type Area, type Axis } from '../board-logic';
import { usePointedImage } from '../pointed-image-context';
import { Ring, Scatter } from '../Scatter';
import { ChooseLine } from '../ClearButton';
import { COUNT, PIXELS, valueTicks } from '../range-logic';
import { Tile } from '../Tile';
import { chosenImages, type PartProps } from './parts';

const SIZE_CELLS = 40;
const sizeDots = (points: number[][], most: number) => points.map(([width, height, images]) => ({ x: width, y: height, radius: 3 + 6 * Math.sqrt(images / most) }));

/** Width against height. The size of a dot is the number of images. */
export function SizeTile({ board, all, isFiltered, filters, onFilterUpdate, className }: PartProps & { isFiltered: boolean; className: string }) {
  // The scale is that of all images, so that nothing moves when a filter changes
  const { x, y } = useMemo(() => {
    const points = all.sizes.points.length > 0 ? all.sizes.points : [[1, 1, 0]];
    return { x: pixelAxis(points.map(([width]) => width), SIZE_CELLS), y: pixelAxis(points.map(([, height]) => height), SIZE_CELLS) };
  }, [all.sizes]);
  const [ticks, lines] = useMemo(() => [x, y].map((axis) => valueTicks([axis.from, axis.to], axis === x ? PIXELS : COUNT)), [x, y]);
  const most = Math.max(...all.sizes.points.map(([, , images]) => images), 1);
  const dots = useMemo(() => sizeDots(board.sizes.points, most), [board.sizes, most]);
  const others = useMemo(() => (isFiltered ? sizeDots(all.sizes.points, most) : undefined), [all.sizes, isFiltered, most]);

  const { points, shown, total } = board.sizes;
  const { width_min, width_max, height_min, height_max } = filters;
  const hasOwn = [width_min, width_max, height_min, height_max].some((end) => end !== undefined);
  const cell = (axis: Axis, value: number, isEnd?: boolean) => Math.max(0, Math.min(axis.count - 1, Math.floor(onAxis(axis, value + (isEnd ? 0 : 1e-6)) * axis.count)));
  const chosen = hasOwn
    ? { left: cell(x, width_min ?? 0), right: cell(x, width_max ?? Infinity, true), top: y.count - 1 - cell(y, height_max ?? Infinity, true), bottom: y.count - 1 - cell(y, height_min ?? 0) }
    : null;
  const missing = hasOwn ? undefined : leftOut(board.total, total, ['image', 'images'], 'of unknown size');
  // The outermost cells are beyond every image, so that side stays open, as it does in the charts of the width and the height
  const filterOf = ({ left, right, top, bottom }: Area) => {
    const [width, height] = ranges({ left, right, top, bottom });
    return {
      width_min: left > 0 ? width.min : undefined,
      width_max: right < x.count - 1 ? width.max : undefined,
      height_min: bottom < y.count - 1 ? height.min : undefined,
      height_max: top > 0 ? height.max : undefined,
    };
  };
  const ranges = ({ left, right, top, bottom }: Area) => [pixelRange(x, left, right), pixelRange(y, y.count - 1 - bottom, y.count - 1 - top)];

  return (
    <Tile
      title="Image size"
      info="Each dot is a size, and the larger it is, the more images have it. Drag over dots to see these images."
      finding={chosen ? chosenImages(board) : points.length === 0 ? 'No image has a known size' : `${percentOf(points[0][2], total)} are ${points[0][0]} × ${points[0][1]} px`}
      missing={missing}
      end={shown === total ? plural(points.length, 'size') : `the ${points.length} most common`}
      className={className}
    >
      <Scatter
        label="Image size"
        x={x}
        y={y}
        dots={dots}
        others={others}
        chosen={chosen}
        describe={(area) => {
          const [width, height] = ranges(area);
          const inside = sum(points.map(([w, h, images]) => (w >= width.min && w <= width.max && h >= height.min && h <= height.max ? images : 0)));
          return `${width.min} to ${width.max} px wide, ${height.min} to ${height.max} px high${shown === total ? `. ${plural(inside, 'image')}` : ''}`;
        }}
        onChoose={(area) => onFilterUpdate(area ? filterOf(area) : { ...noRange('width'), ...noRange('height') })}
        lines={lines}
        ticks={ticks}
        className="h-[210px]"
      >
        <SizeMark x={x} y={y} />
      </Scatter>
      <ChooseLine of="Image size" hint="Width across, height up. Drag over dots to filter." isChosen={chosen !== null} onClear={() => onFilterUpdate({ ...noRange('width'), ...noRange('height') })} />
    </Tile>
  );
}

function SizeMark({ x, y }: { x: Axis; y: Axis }) {
  const numbers = usePointedImage()?.numbers;
  return numbers?.width && numbers.height ? <Ring x={x} y={y} at={[numbers.width, numbers.height]} /> : null;
}
