/** Two handles below a chart of bars. They choose whole bars, and the gallery is asked once they are let go. */

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';
import { GUTTER } from './Frame';
import type { Chosen } from './range-logic';

interface RangeBarProps {
  label: string;
  /** Bars of the chart. */
  count: number;
  /** The chosen bars, or all of them. */
  chosen: Chosen;
  /** Where the handles stand, from 0 to 1. */
  places: readonly [from: number, to: number];
  /** What is chosen is said in colour. */
  isChosen: boolean;
  /** The number at the edge before a bar. */
  say: (edge: number) => string;
  /** While a handle moves. Nothing when it goes back. */
  onDraft: (next: Chosen | null) => void;
  onChoose: (next: Chosen) => void;
  onClear: () => void;
}

/** After the last key, in milliseconds, so that a key that is held asks the gallery once. */
const PAUSE = 400;
const SIDES = ['from', 'to'] as const;

export function RangeBar({ label, count, chosen, places, isChosen, say, onDraft, onChoose, onClear }: RangeBarProps) {
  const track = useRef<HTMLDivElement>(null);
  const handles = useRef<(HTMLDivElement | null)[]>([]);
  /** What moves, from where it began. Both handles move together when the part between them is dragged. */
  const drag = useRef<{ moves: 'from' | 'to' | 'both'; at: number; start: Chosen; next: Chosen } | null>(null);
  const keys = useRef<{ next: Chosen; timer: number } | null>(null);
  useEffect(() => () => window.clearTimeout(keys.current?.timer), []);

  /** The edge nearest to the pointer. */
  const edgeAt = (event: PointerEvent) => {
    const { left, width } = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(count, Math.round(((event.clientX - left) / width) * count)));
  };
  const moved = (side: 'from' | 'to', edge: number, [first, last]: Chosen): Chosen =>
    side === 'from' ? [Math.max(0, Math.min(edge, last)), last] : [first, Math.min(count - 1, Math.max(edge - 1, first))];

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // What the keys reached is applied now, but `chosen` has it only after the next drawing
    const start = keys.current?.next ?? chosen;
    const hasChoice = isChosen || keys.current !== null;
    finishKeys();
    const edge = edgeAt(event);
    const held = (event.target as HTMLElement).closest<HTMLElement>('[data-side]')?.dataset.side as 'from' | 'to' | undefined;
    const isBetween = edge > start[0] && edge < start[1] + 1;
    const nearest = Math.abs(edge - start[0]) <= Math.abs(edge - start[1] - 1) ? 'from' : 'to';
    const moves = held ?? (isBetween && hasChoice ? 'both' : nearest);
    drag.current = { moves, at: edge, start, next: start };
    event.currentTarget.setPointerCapture(event.pointerId);
    handles.current[moves === 'to' ? 1 : 0]?.focus();
    event.preventDefault();
    // Beside the handles the nearest one comes to the pointer
    if (!held && moves !== 'both') move(edge);
  };
  const move = (edge: number) => {
    const now = drag.current!;
    if (now.moves === 'both') {
      const [first, last] = now.start;
      const by = Math.max(-first, Math.min(count - 1 - last, edge - now.at));
      now.next = [first + by, last + by];
    } else now.next = moved(now.moves, edge, now.start);
    onDraft(now.next);
  };
  const onPointerUp = () => {
    const now = drag.current;
    if (!now) return;
    drag.current = null;
    onDraft(null);
    if (now.next[0] !== now.start[0] || now.next[1] !== now.start[1]) onChoose(now.next);
  };
  const cancel = () => {
    drag.current = null;
    window.clearTimeout(keys.current?.timer);
    keys.current = null;
    onDraft(null);
  };

  const finishKeys = () => {
    const now = keys.current;
    if (!now) return;
    cancel();
    onChoose(now.next);
  };
  const onKeyDown = (side: 'from' | 'to') => (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      // Nothing of this to undo: then it closes what Escape closes elsewhere
      if (!drag.current && !keys.current && !isChosen) return;
      const isMoving = !!drag.current || !!keys.current;
      cancel();
      if (!isMoving) onClear();
    } else if (event.key === 'Enter') finishKeys();
    else {
      const now = keys.current?.next ?? chosen;
      const edge = side === 'from' ? now[0] : now[1] + 1;
      const next = { ArrowLeft: edge - 1, ArrowDown: edge - 1, ArrowRight: edge + 1, ArrowUp: edge + 1, PageDown: edge - 5, PageUp: edge + 5, Home: 0, End: count }[event.key];
      if (next === undefined) return;
      const range = moved(side, next, now);
      window.clearTimeout(keys.current?.timer);
      keys.current = { next: range, timer: window.setTimeout(finishKeys, PAUSE) };
      onDraft(range);
    }
    event.preventDefault();
  };

  return (
    <div
      ref={track}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => drag.current && move(edgeAt(event))}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      className={cn('relative h-6 cursor-pointer touch-pan-y select-none', GUTTER)}
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 bg-track" />
      <span
        aria-hidden="true"
        className={cn('absolute top-1/2 h-[3px] -translate-y-1/2 bg-brand-500', isChosen && 'cursor-grab before:absolute before:inset-x-0 before:-inset-y-2.5 active:cursor-grabbing')}
        style={{ left: `${100 * places[0]}%`, right: `${100 * (1 - places[1])}%` }}
      />
      {SIDES.map((side, at) => (
        <div
          key={side}
          ref={(element) => {
            handles.current[at] = element;
          }}
          role="slider"
          tabIndex={0}
          data-side={side}
          aria-label={`${label}, ${side}`}
          aria-valuemin={0}
          aria-valuemax={count}
          aria-valuenow={chosen[at] + at}
          aria-valuetext={say(chosen[at] + at)}
          onKeyDown={onKeyDown(side)}
          onBlur={finishKeys}
          className="absolute top-1/2 z-10 size-3.5 -translate-1/2 cursor-ew-resize touch-none rounded-full border-2 border-brand-500 bg-knob outline-offset-2 transition-transform duration-100 before:absolute before:-inset-[7px] hover:scale-115 active:scale-115 motion-reduce:transition-none pointer-coarse:before:-inset-[17px]"
          style={{ left: `${100 * places[at]}%` }}
        />
      ))}
    </div>
  );
}
