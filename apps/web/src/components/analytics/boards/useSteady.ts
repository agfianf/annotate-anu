import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Keeps what was used last where it is on the screen.
 *
 * A choice makes the toolbar higher and changes the sentences above a chart. Without this the bar that somebody clicked moves away from the pointer, and a second click does not take it off. As soon as the charts are scrolled in any other way it lets go.
 */
export function useSteady(board: RefObject<HTMLElement | null>) {
  const used = useRef<{ element: Element; top: number; scrolled: number } | null>(null);

  const remember = ({ target }: { target: EventTarget }) => {
    const element = (target as Element).closest('[data-group] :is([role=slider], button, input)');
    const scroller = board.current?.parentElement;
    used.current = element && scroller ? { element, top: element.getBoundingClientRect().top, scrolled: scroller.scrollTop } : null;
  };

  // After every drawing: the numbers of a choice come later than the choice
  useLayoutEffect(() => {
    const scroller = board.current?.parentElement;
    const now = used.current;
    if (!now || !scroller) return;
    if (!now.element.isConnected || Math.abs(scroller.scrollTop - now.scrolled) > 1) {
      used.current = null;
      return;
    }
    const moved = now.element.getBoundingClientRect().top - now.top;
    if (Math.abs(moved) >= 1) scroller.scrollBy({ top: moved, behavior: 'instant' });
    now.scrolled = scroller.scrollTop;
  });

  return { onPointerDownCapture: remember, onKeyDownCapture: remember };
}
