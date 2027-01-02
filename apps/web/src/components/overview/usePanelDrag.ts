/** Drags a panel by its strip, with a mouse, a pen or a finger. The panel stays where it is until it is let go: only its name follows the pointer, and a blue line shows where it would go. */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Side } from '@/lib/board';
import { edgeSpeed } from '@/lib/tile-drag';

export interface Drop {
  target: string;
  side: Side;
}

interface Options {
  /** All panels are below each other. */
  isStacked: () => boolean;
  /** Whether a drop there would change anything. */
  doesMove: (id: string, drop: Drop) => boolean;
  onDrop: (id: string, drop: Drop) => void;
}

/** So far from where it began, a press is a drag. */
const BEGINS_AFTER = 6;
/** This near the upper or lower edge of a panel, the one that is dragged gets a row of its own. */
const EDGE = 48;
/** The bar of the page stays over the board. */
const BAR = 69;

/** The place of the name next to the pointer. */
const followPointer = (element: HTMLElement | null, x: number, y: number) => {
  if (element) element.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
};

function dropAt(x: number, y: number, isStacked: boolean): Drop | null {
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-panel]');
  if (!element) return null;
  const target = element.dataset.panel!;
  // The place under the last panel
  if (element.hasAttribute('data-end')) return { target, side: 'below' };
  const box = element.getBoundingClientRect();
  if (isStacked) return { target, side: y < box.top + box.height / 2 ? 'above' : 'below' };
  const edge = Math.min(EDGE, box.height / 4);
  if (y < box.top + edge) return { target, side: 'above' };
  if (y > box.bottom - edge) return { target, side: 'below' };
  return { target, side: x < box.left + box.width / 2 ? 'left' : 'right' };
}

export function usePanelDrag(given: Options) {
  const options = useRef(given);
  useEffect(() => {
    options.current = given;
  });
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const name = useRef<HTMLElement | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  const onPointerDown = useCallback((id: string, event: ReactPointerEvent) => {
    if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest('button')) return;
    // No text is selected on the way
    event.preventDefault();
    stopDrag.current?.();
    const start = { x: event.clientX, y: event.clientY };
    pointer.current = start;
    const { pointerId } = event;
    const listeners = new AbortController();
    const { signal } = listeners;
    let isDragging = false;
    let frame = 0;
    let last = performance.now();
    let place: Drop | null = null;

    const look = () => {
      const next = dropAt(pointer.current.x, pointer.current.y, options.current.isStacked());
      const found = next && options.current.doesMove(id, next) ? next : null;
      if (found?.target === place?.target && found?.side === place?.side) return;
      place = found;
      setDrop(found);
    };
    const stop = () => {
      listeners.abort();
      cancelAnimationFrame(frame);
      stopDrag.current = null;
      document.documentElement.style.cursor = '';
      setDragged(null);
      setDrop(null);
    };
    const tick = (now: number) => {
      const speed = edgeSpeed(pointer.current.y, BAR, window.innerHeight);
      if (speed !== 0) window.scrollBy({ top: (speed * Math.min(now - last, 50)) / 1000, behavior: 'instant' });
      last = now;
      followPointer(name.current, pointer.current.x, pointer.current.y);
      look();
      frame = requestAnimationFrame(tick);
    };
    stopDrag.current = stop;

    window.addEventListener('pointermove', (move) => {
      if (move.pointerId !== pointerId) return;
      // Let go outside of the window, where nothing tells about it
      if (!(move.buttons & 1)) return stop();
      pointer.current = { x: move.clientX, y: move.clientY };
      if (isDragging || Math.hypot(move.clientX - start.x, move.clientY - start.y) < BEGINS_AFTER) return;
      isDragging = true;
      document.documentElement.style.cursor = 'grabbing';
      setDragged(id);
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }, { signal });
    window.addEventListener('pointerup', (up) => {
      if (up.pointerId !== pointerId) return;
      if (isDragging) {
        pointer.current = { x: up.clientX, y: up.clientY };
        // A quick drag can end before the next frame
        look();
      }
      const found = place;
      stop();
      if (found) options.current.onDrop(id, found);
    }, { signal });
    window.addEventListener('pointercancel', (cancel) => { if (cancel.pointerId === pointerId) stop(); }, { signal });
    window.addEventListener('keydown', (key) => {
      if (key.key !== 'Escape') return;
      key.preventDefault();
      stop();
    }, { signal, capture: true });
  }, []);

  /** For the element with the name, which is there only during a drag. */
  const nameRef = useCallback((element: HTMLElement | null) => {
    name.current = element;
    followPointer(element, pointer.current.x, pointer.current.y);
  }, []);
  return { dragged, drop, onPointerDown, nameRef };
}
