import { useEffect, useRef, type RefObject } from 'react';
import { addLayer, isTopLayer } from '@/lib/layers';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last: only the top one reacts to Escape and Tab. */
const openDialogs: HTMLElement[] = [];

export const isDialogOpen = () => openDialogs.length > 0;

/**
 * The keyboard side of a modal dialog: focus moves in when it opens, stays in while Tab is used,
 * and returns to where it was on close. Escape closes the innermost dialog.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, isOpen: boolean, onEscape?: () => void) {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!isOpen || !dialog) return;
    const opener = document.activeElement;
    openDialogs.push(dialog);
    const removeLayer = addLayer(dialog);
    const visible = () =>
      [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.getClientRects().length > 0);

    if (!dialog.contains(document.activeElement)) {
      const field = dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, [role="combobox"]');
      (field ?? dialog).focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs.at(-1) !== dialog || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        // A menu or a list that is open over the dialog closes first
        if (!escapeRef.current || !isTopLayer(dialog)) return;
        event.stopPropagation();
        escapeRef.current();
      } else if (event.key === 'Tab') {
        const items = visible();
        const first = items[0] ?? dialog;
        const last = items.at(-1) ?? dialog;
        const active = document.activeElement;
        // Menus that a dialog opens live outside of it; leave their focus alone.
        if (active !== document.body && !dialog.contains(active)) return;
        const atEdge = event.shiftKey ? active === first || active === dialog : active === last;
        if (atEdge || active === document.body) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      removeLayer();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [isOpen, ref]);
}
