/**
 * The keyboard and focus side of the large view, a modal dialog over the whole window.
 *
 * The app below is inert while it is open. The tag picker opens its panel beside the dialog in `body`, so Tab goes through the dialog and through whatever stands after it there, and Escape in such a panel belongs to the panel. On close, the focus goes back to what opened the view, or to the tile of the image that was shown last. When that one has left the list, it goes to the tile that took its place.
 */

import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

const FOCUSABLE = ['a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])'].map((kind) => `${kind}:not([tabindex="-1"])`).join(',');

/** Everything that Tab may reach, in the order of the page. */
function reachable(dialog: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (let element: Element | null = dialog; element; element = element.nextElementSibling) {
    if (element.id === 'root') continue;
    found.push(...[...element.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((control) => control.offsetParent !== null || control === document.activeElement));
  }
  return found;
}

interface ViewerDialogOptions {
  imageId: string;
  restoreFocusTo?: HTMLElement | null;
  /** Finds the control of the tile that took the place, once the one of the open image has left the list. */
  placeSelector?: string;
  onClose: () => void;
}

export function useViewerDialog(ref: RefObject<HTMLElement | null>, { imageId, restoreFocusTo, placeSelector, onClose }: ViewerDialogOptions) {
  const current = useRef({ imageId, placeSelector, onClose });
  useEffect(() => {
    current.current = { imageId, placeSelector, onClose };
  });

  useEffect(() => {
    const active = document.activeElement;
    const opener = restoreFocusTo ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    const firstImageId = current.current.imageId;
    const app = document.getElementById('root');
    const { overflow } = document.body.style;
    app?.setAttribute('inert', '');
    app?.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = 'hidden';
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();

    // With the focus on `body`, a key press never comes past the dialog.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target !== document.body && event.target !== document.documentElement)) return;
      event.preventDefault();
      current.current.onClose();
    };
    document.addEventListener('keydown', onEscape);

    return () => {
      document.removeEventListener('keydown', onEscape);
      app?.removeAttribute('inert');
      app?.removeAttribute('aria-hidden');
      document.body.style.overflow = overflow;
      const { imageId: lastImageId, placeSelector: place } = current.current;
      const tile = document.querySelector<HTMLElement>(`[data-image-id="${CSS.escape(lastImageId)}"] [data-tile-control="open"]`) ?? (place ? document.querySelector<HTMLElement>(place) : null);
      const isOpenerThere = !!opener?.isConnected;
      // After some steps, the place to go on is the image that was shown last, and not the one where it began.
      const target = lastImageId !== firstImageId ? (tile ?? opener) : isOpenerThere ? opener : tile;
      target?.focus({ preventScroll: true });
    };
    // Once for each opening: going to the next image must not move the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** True when the key was for the dialog itself. */
  return useCallback(
    (event: ReactKeyboardEvent): boolean => {
      const dialog = ref.current;
      if (!dialog) return false;
      if (event.key === 'Escape') {
        if (!dialog.contains(event.target as Node)) return true;
        event.preventDefault();
        event.stopPropagation();
        current.current.onClose();
        return true;
      }
      if (event.key !== 'Tab') return false;
      const controls = reachable(dialog);
      const active = document.activeElement as HTMLElement;
      const isOutside = active === dialog || !controls.includes(active);
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (isOutside || active === edge) {
        event.preventDefault();
        ((event.shiftKey ? controls.at(-1) : controls[0]) ?? dialog).focus();
      }
      return true;
    },
    [ref]
  );
}
