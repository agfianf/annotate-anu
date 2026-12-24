/**
 * A detection that runs over the form, as a model would see it: a box round a part, drawn from its top left corner, with a name and a number that counts up. It is decoration, and nothing depends on it.
 *
 * A part is any element inside that has `data-part`, with one of the names below. A click on a field finds that field, and so does the Tab key. `find` finds all parts, one after the other.
 */
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { softColors } from '@/lib/colors';
import { cn } from '@/lib/utils';
import './detection.css';

export interface DetectionHandle {
  /** Resolves when every box is drawn, which is at once with reduced motion. Never when the page is left before that. */
  find: () => Promise<void>;
  clear: () => void;
}

const PARTS = {
  Logo: { color: '#8b5cf6', sure: [0.99] },
  Heading: { color: '#06b6d4', sure: [0.98] },
  'Text field': { color: '#3b82f6', sure: [0.97, 0.96, 0.98, 0.95] },
  Choice: { color: '#eab308', sure: [0.94] },
  Button: { color: '#f97316', sure: [0.99] },
  Link: { color: '#ec4899', sure: [0.93] },
};
type PartName = keyof typeof PARTS;
const FIELDS = '[data-part="Text field"], [data-part="Choice"]';

/** Milliseconds from the first box to the last, and how long one box takes, as in `detection.css`. */
const SPREAD = 340;
const BOX = 300;
/** Milliseconds that the page waits for all of it: a little longer, for the time until the first box shows. */
const WAIT = 700;
/** Milliseconds in which the number of a single field counts up. */
const COUNT = 1000;
/** Pixels between a part and the outer edge of its box, so that the focus ring fits in between. */
const ROOM = 6;

interface Box {
  part: HTMLElement;
  name: PartName;
  nth: number;
  sure: number;
  wait: number;
}

function look(frame: HTMLElement): Box[] {
  const seen: Partial<Record<PartName, number>> = {};
  return Array.from(frame.querySelectorAll<HTMLElement>('[data-part]'), (part, nth) => {
    const name = part.dataset.part as PartName;
    const same = seen[name] ?? 0;
    seen[name] = same + 1;
    const { sure } = PARTS[name];
    return { part, name, nth, sure: sure[same % sure.length], wait: 0 };
  });
}

/** Where a part is in the frame. Unlike its rectangle on the screen, this leaves out that a button shrinks while it is pressed. */
function placeOf(part: HTMLElement, frame: HTMLElement) {
  let left = 0;
  let top = 0;
  for (let at: Element | null = part; at instanceof HTMLElement && at !== frame; at = at.offsetParent) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  return { left, top, width: part.offsetWidth, height: part.offsetHeight };
}

export function Detection({ ref, className, children }: { ref?: Ref<DetectionHandle>; className?: string; children: ReactNode }) {
  const isCalm = useReducedMotion();
  const [found, setFound] = useState<{ boxes: Box[]; isAll: boolean } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const timer = useRef(0);

  useImperativeHandle(ref, () => {
    const clear = () => {
      window.clearTimeout(timer.current);
      setFound(null);
    };
    const find = () => {
      const boxes = frame.current ? look(frame.current) : [];
      const step = SPREAD / Math.max(1, boxes.length - 1);
      window.clearTimeout(timer.current);
      setFound({ boxes: boxes.map((box, i) => ({ ...box, wait: Math.round(i * step) })), isAll: true });
      if (isCalm) return Promise.resolve();
      return new Promise<void>((resolve) => {
        timer.current = window.setTimeout(resolve, WAIT);
      });
    };
    return { find, clear };
  }, [isCalm]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    const form = frame.current;
    if (!form) return;
    const off = new AbortController();
    const { signal } = off;
    // The focus alone says too little: the page sets it by itself when it opens and on a wrong value, and it comes back with the window.
    let isTabbing = false;
    const fieldOf = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>(FIELDS) : null);
    const findOne = (part: HTMLElement) =>
      setFound((now) => (now?.isAll || now?.boxes[0]?.part === part ? now : { boxes: look(form).filter((box) => box.part === part), isAll: false }));

    window.addEventListener('keydown', (event) => { isTabbing = event.key === 'Tab'; }, { capture: true, signal });
    window.addEventListener('keyup', () => { isTabbing = false; }, { capture: true, signal });
    form.addEventListener('click', (event) => {
      const part = fieldOf(event);
      if (part) findOne(part);
    }, { signal });
    form.addEventListener('focusin', (event) => {
      const part = fieldOf(event);
      if (part && isTabbing) findOne(part);
    }, { signal });
    form.addEventListener('focusout', (event) => {
      const part = fieldOf(event);
      if (!part || part.contains(event.relatedTarget as Node | null)) return;
      setFound((now) => (now && !now.isAll && now.boxes[0]?.part === part ? null : now));
    }, { signal });
    return () => off.abort();
  }, []);

  useLayoutEffect(() => {
    const form = frame.current;
    const spans = layer.current?.children;
    if (!found || !form || !spans) return;
    const place = () =>
      found.boxes.forEach(({ part }, i) => {
        const { left, top, width, height } = placeOf(part, form);
        const box = { left: left - ROOM, top: top - ROOM, width: width + 2 * ROOM, height: height + 2 * ROOM };
        for (const [side, value] of Object.entries(box)) (spans[i] as HTMLElement).style.setProperty(side, `${value}px`);
      });
    place();
    // A message that comes or goes moves the parts below it.
    const resized = new ResizeObserver(place);
    resized.observe(form);
    return () => resized.disconnect();
  }, [found]);

  // The numbers are written straight into the page, so that nothing renders while they move.
  useEffect(() => {
    if (!found || isCalm) return;
    const numbers = layer.current?.querySelectorAll('i');
    const end = found.isAll ? SPREAD + BOX : COUNT;
    const start = performance.now();
    let isCounted = false;
    const timer = window.setInterval(() => {
      const passed = performance.now() - start;
      found.boxes.forEach(({ sure, wait }, i) => {
        // While the page waits for the server, a number changes a few times a second.
        if (isCounted && Math.random() > 0.25) return;
        const left = 1 - Math.min(1, Math.max(0, (passed - wait) / (end - wait)));
        const missing = left > 0 ? sure * left ** 3 + Math.random() * 0.08 * left : isCounted ? Math.random() * 0.03 : 0;
        if (numbers?.[i]) numbers[i].textContent = Math.max(0, sure - missing).toFixed(2);
      });
      isCounted = passed >= end;
      if (isCounted && !found.isAll) window.clearInterval(timer);
    }, 45);
    return () => window.clearInterval(timer);
  }, [found, isCalm]);

  return (
    <div ref={frame} className={cn('relative', className)}>
      {children}
      {found && (
        <div ref={layer} aria-hidden="true" className="detection">
          {found.boxes.map(({ name, nth, sure, wait }) => {
            const { color } = PARTS[name];
            const { ground, text } = softColors(color);
            return (
              <span key={`${found.isAll}-${nth}`} style={{ borderColor: color, '--wait': `${wait}ms` } as CSSProperties}>
                <b style={{ backgroundColor: ground, color: text }}>
                  {name} <i className="not-italic">{(isCalm ? sure : 0).toFixed(2)}</i>
                </b>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
