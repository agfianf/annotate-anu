import { memo, type ReactNode } from 'react';
import { onAxis, type Area, type Axis } from './board-logic';
import { Frame } from './Frame';
import { Plot } from './Plot';
import type { Tick } from './range-logic';

export interface Dot {
  x: number;
  y: number;
  color?: string;
  /** In pixels. */
  radius: number;
}

interface ScatterProps {
  label: string;
  x: Axis;
  y: Axis;
  dots: Dot[];
  /** Dots of all images, drawn in grey behind. */
  others?: Dot[];
  chosen: Area | null;
  describe: (area: Area) => string;
  onChoose: (area: Area | null) => void;
  /** Upright line at this number. */
  line?: number;
  /** Numbers at the left, from 0 at the bottom to 1, and below. */
  lines: Tick[];
  ticks: Tick[];
  className?: string;
  /** What marks the image under the pointer. */
  children?: ReactNode;
}

/** A chart of dots. The y axis points up, and the cells one chooses count from the top. */
export function Scatter({ label, x, y, dots, others, chosen, describe, onChoose, line, lines, ticks, className, children }: ScatterProps) {
  return (
    <Frame lines={lines} ticks={ticks} className={className}>
      <Plot label={label} columns={x.count} rows={y.count} chosen={chosen} describe={describe} onChoose={onChoose} className="absolute inset-0">
        {line !== undefined && <span aria-hidden="true" className="absolute inset-y-0 border-l border-rule" style={{ left: `${100 * onAxis(x, line)}%` }} />}
        <Dots x={x} y={y} dots={dots} others={others} chosen={chosen} />
        {children}
      </Plot>
    </Frame>
  );
}

const Dots = memo(
  function Dots({ x, y, dots, others = [], chosen }: Pick<ScatterProps, 'x' | 'y' | 'dots' | 'others' | 'chosen'>) {
    const isChosen = (dot: Dot) => {
      const [column, row] = [onAxis(x, dot.x) * x.count, (1 - onAxis(y, dot.y)) * y.count];
      return !chosen || (column >= chosen.left && column <= chosen.right + 1 && row >= chosen.top && row <= chosen.bottom + 1);
    };
    const circle = (dot: Dot, key: string, color: string, opacity?: number) => (
      <circle key={key} cx={`${100 * onAxis(x, dot.x)}%`} cy={`${100 * (1 - onAxis(y, dot.y))}%`} r={dot.radius} fill={color} fillOpacity={opacity} stroke="hsl(var(--background))" strokeWidth={1} />
    );
    return (
      <svg aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
        {others.map((dot, at) => circle({ ...dot, radius: Math.min(dot.radius, 3) }, `other-${at}`, 'var(--others)'))}
        {dots.map((dot, at) => (isChosen(dot) ? null : circle(dot, `left-${at}`, 'var(--others)')))}
        {dots.map((dot, at) => (isChosen(dot) ? circle(dot, String(at), dot.color ?? 'var(--color-brand-500)', dot.color ? undefined : 0.6) : null))}
      </svg>
    );
  },
  (before, after) => before.dots === after.dots && before.others === after.others && JSON.stringify(before.chosen) === JSON.stringify(after.chosen)
);

/** A ring around the place of one image. */
export const Ring = ({ x, y, at }: { x: Axis; y: Axis; at: [x: number, y: number] }) => (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute z-10 size-3.5 -translate-1/2 rounded-full border-2 border-(--chart-mark)"
    style={{ left: `${100 * onAxis(x, at[0])}%`, top: `${100 * (1 - onAxis(y, at[1]))}%` }}
  />
);
