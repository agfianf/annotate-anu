import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from '@/components/ui/icons';

/** An explanation behind an icon, for the pointer and for the keyboard. */
export function InfoTip({ label, children }: { label: string; children: string }) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const show = () => {
    const box = anchor.current?.getBoundingClientRect();
    // Half its width plus a margin, so that it stays inside the window
    if (box) setPosition({ top: box.top - 8, left: Math.min(box.left + box.width / 2, window.innerWidth - 148) });
  };
  const hide = () => setPosition(null);
  return (
    <>
      <button ref={anchor} type="button" aria-label={label} aria-describedby={position ? id : undefined} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} className="shrink-0 cursor-help rounded-xs text-gray-600 hover:text-gray-900">
        <Info className="size-3.5" />
      </button>
      {position &&
        createPortal(
          <div id={id} role="tooltip" style={position} className="pointer-events-none fixed z-[99999] w-[280px] -translate-x-1/2 -translate-y-full rounded-xs border border-rule bg-white px-3 py-2 text-xs text-gray-900 shadow-xl">
            {children}
          </div>,
          document.body
        )}
    </>
  );
}
