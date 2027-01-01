import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The native modal top layer makes the rest of the document inert and traps focus. */
export function SidebarConfirmDialog({ title, onClose, pending, children }: { title: string; onClose: () => void; pending: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    const dialog = ref.current!;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => { dialog.close(); document.body.style.overflow = overflow; if (opener?.isConnected) opener.focus(); };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
      className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-auto rounded-xs bg-white p-0 text-gray-900 shadow-2xl backdrop:bg-gray-900/50 dark:ring-1 dark:ring-gray-200 dark:backdrop:bg-black/60"
    >
      <h2 id={titleId} className="type-finding border-b border-rule px-6 py-4">
        {title}
      </h2>
      {children}
    </dialog>,
    document.body
  );
}
