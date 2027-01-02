/** The whole history over the right side of the page. */

import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { X } from '@/components/ui/icons';
import { useDialog } from '@/hooks/useDialog';

export function HistorySheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(sheet, true, onClose);
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-end bg-gray-900/50 dark:bg-black/60"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="flex h-dvh w-full max-w-[640px] flex-col bg-white shadow-2xl outline-none dark:ring-1 dark:ring-gray-200">
        <header className="flex h-[69px] shrink-0 items-center justify-between gap-4 border-b border-rule px-4 sm:px-6">
          <h2 id={titleId} className="type-finding text-gray-900">
            History
          </h2>
          <Button variant="ghost" size="icon" className="-mr-2" onClick={onClose} aria-label="Close the history" title="Close (Esc)">
            <X />
          </Button>
        </header>
        {children}
      </div>
    </div>,
    document.body
  );
}
