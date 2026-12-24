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
  return createPortal(<dialog ref={ref} aria-labelledby={titleId} aria-modal="true" onCancel={event => { event.preventDefault(); if (!pending) onClose(); }} className="even-borders m-auto w-[min(28rem,calc(100vw-2rem))] max-h-[90dvh] overflow-auto rounded-lg bg-white p-0 shadow-xl backdrop:bg-black/50">
    <h2 id={titleId} className="px-6 py-4 text-lg font-semibold">{title}</h2>{children}
  </dialog>, document.body);
}
