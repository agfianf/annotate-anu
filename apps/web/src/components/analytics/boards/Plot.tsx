/** The ground of every chart one can choose in: a grid of cells to click, to drag over and to walk through with the keys. */

import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { isSameArea, type Area } from './board-logic';

interface PlotProps {
  /** What the chart shows, for screen readers. */
  label: string;
  columns: number;
  rows?: number;
  /** What the filters choose at the moment. */
  chosen: Area | null;
  /** What is in an area, in words. */
  describe: (area: Area) => string;
  /** With nothing when the choice is taken off. */
  onChoose: (area: Area | null) => void;
  /** What is about to be chosen, while the pointer is down or the keys move. */
  onDraft?: (area: Area | null) => void;
  /** Bars say what is chosen by their colour, and need no frame around it. */
  isPlain?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

interface Cell {
  x: number;
  y: number;
}

const between = (one: Cell, other: Cell): Area => ({
  left: Math.min(one.x, other.x),
  top: Math.min(one.y, other.y),
  right: Math.max(one.x, other.x),
  bottom: Math.max(one.y, other.y),
});

const limit = (value: number, count: number) => Math.max(0, Math.min(count - 1, value));

const STEPS: Record<string, [x: number, y: number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function Plot({ label, columns, rows = 1, chosen, describe, onChoose, onDraft, isPlain, className, style, children }: PlotProps) {
  const help = useId();
  /** From where a drag or a choice by keys began, and where it is now. */
  const [area, keepArea] = useState<{ from: Cell; to: Cell; by: 'pointer' | 'keys' } | null>(null);
  const [tip, setTip] = useState<{ left: number; top: number; area: Area } | null>(null);
  const isDragging = useRef(false);
  const setArea = (next: typeof area) => {
    if (next || area) onDraft?.(next && between(next.from, next.to));
    keepArea(next);
  };

  const cellAt = (event: PointerEvent<HTMLElement>): Cell => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: limit(Math.floor(((event.clientX - box.left) / box.width) * columns), columns),
      y: limit(Math.floor(((event.clientY - box.top) / box.height) * rows), rows),
    };
  };
  const choose = (next: Area) => onChoose(isSameArea(chosen, next) ? null : next);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    isDragging.current = true;
    const cell = cellAt(event);
    setArea({ from: cell, to: cell, by: 'pointer' });
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const to = cellAt(event);
    const from = isDragging.current && area ? area.from : to;
    if (isDragging.current && !(area && area.to.x === to.x && area.to.y === to.y)) setArea({ from, to, by: 'pointer' });
    setTip({ left: event.clientX, top: event.clientY, area: between(from, to) });
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    if (!isDragging.current || !area) return;
    isDragging.current = false;
    setArea(null);
    choose(between(area.from, cellAt(event)));
  };
  const stop = () => {
    isDragging.current = false;
    setArea(null);
    setTip(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const now = area ?? start();
    const step = STEPS[event.key];
    if (step) {
      const to = { x: limit(now.to.x + step[0], columns), y: limit(now.to.y + step[1], rows) };
      // The first key after the focus begins where the choice is
      setArea({ from: event.shiftKey ? now.from : to, to, by: 'keys' });
    } else if (event.key === 'Enter' || event.key === ' ') choose(between(now.from, now.to));
    else if ((event.key === 'Escape' && (chosen || area)) || event.key === 'Delete' || event.key === 'Backspace') {
      setArea(null);
      if (chosen) onChoose(null);
    } else return;
    event.preventDefault();
  };
  const start = (): { from: Cell; to: Cell } =>
    chosen ? { from: { x: chosen.left, y: chosen.top }, to: { x: chosen.right, y: chosen.bottom } } : { from: { x: 0, y: 0 }, to: { x: 0, y: 0 } };

  const shown = isPlain && area?.by !== 'keys' ? null : area ? between(area.from, area.to) : chosen;
  const current = area ?? start();

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-describedby={help}
      aria-valuemin={0}
      aria-valuemax={columns * rows - 1}
      aria-valuenow={current.to.y * columns + current.to.x}
      aria-valuetext={describe(between(current.from, current.to))}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={stop}
      onPointerLeave={() => setTip(null)}
      onBlur={() => !isDragging.current && setArea(null)}
      onKeyDown={onKeyDown}
      className={cn('relative cursor-crosshair touch-pan-y select-none', className)}
      style={style}
    >
      {children}
      {shown && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute z-10 outline-2 outline-(--chart-mark)"
          style={{
            left: `${(100 * shown.left) / columns}%`,
            top: `${(100 * shown.top) / rows}%`,
            width: `${(100 * (shown.right - shown.left + 1)) / columns}%`,
            height: `${(100 * (shown.bottom - shown.top + 1)) / rows}%`,
          }}
        />
      )}
      <span id={help} className="sr-only">
        The arrow keys move through the chart, with Shift they widen the choice. Enter shows the images, Escape takes the filter off.
      </span>
      {area?.by === 'keys' && !tip && <span aria-hidden="true" className="absolute -top-1 left-0 z-20 -translate-y-full rounded-xs bg-chip px-2 py-1 text-xs text-white">{describe(between(area.from, area.to))}</span>}
      {tip &&
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-[99999] max-w-64 rounded-xs bg-chip px-2 py-1.5 text-xs text-white"
            style={{ top: tip.top - 12, left: tip.left, transform: `translate(${tip.left > window.innerWidth - 280 ? 'calc(-100% - 8px)' : '12px'}, -100%)` }}
          >
            <span className="block">{describe(tip.area)}</span>
            <span className="block opacity-70">{area?.by === 'pointer' && !isSameArea(tip.area, { left: area.from.x, right: area.from.x, top: area.from.y, bottom: area.from.y }) ? 'Let go to filter' : isSameArea(chosen, tip.area) ? 'Click to take off' : 'Click to filter'}</span>
          </div>,
          document.body
        )}
    </div>
  );
}
