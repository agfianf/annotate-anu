import { type ReactNode, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from '@/components/ui/icons';
import { useDialog } from '@/hooks/useDialog';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { EASINGS } from '@/lib/motion-config';

const MAX_WIDTH = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
};

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Buttons that stay in view below the scrolling content. */
  footer?: ReactNode;
  showCloseButton?: boolean;
  /** While true, neither Escape, the backdrop nor the close button ends the dialog. */
  blocking?: boolean;
  maxWidth?: keyof typeof MAX_WIDTH;
}

/**
 * The dialog of the app. Opens in 200 ms (backdrop fades, panel rises 8 px and settles), closes in
 * 140 ms. With reduced motion it only fades.
 */
export function Modal({ isOpen, ...props }: ModalProps) {
  return createPortal(<AnimatePresence>{isOpen && <ModalPanel {...props} />}</AnimatePresence>, document.body);
}

function ModalPanel({
  onClose,
  title,
  description,
  children,
  footer,
  showCloseButton = true,
  blocking = false,
  maxWidth = '2xl',
}: Omit<ModalProps, 'isOpen'>) {
  const prefersReducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialog(panelRef, true, blocking ? undefined : onClose);

  const offset = prefersReducedMotion ? {} : { y: 8, scale: 0.98 };
  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4 dark:bg-black/60"
      onMouseDown={(event) => {
        if (!blocking && event.target === event.currentTarget) onClose();
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.2, ease: EASINGS.easeOut } }}
      exit={{ opacity: 0, transition: { duration: 0.14, ease: EASINGS.easeIn } }}
    >
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-(--kept-2xl,2px) bg-white shadow-2xl outline-none dark:ring-1 dark:ring-gray-200 sm:max-h-[85dvh] ${MAX_WIDTH[maxWidth]}`}
        initial={offset}
        animate={{ y: 0, scale: 1, transition: { duration: 0.2, ease: EASINGS.easeOut } }}
        exit={{ ...offset, transition: { duration: 0.14, ease: EASINGS.easeIn } }}
      >
        <div className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-gray-900 quiet:type-finding">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-0.5 text-sm text-gray-600">
                {description}
              </p>
            )}
          </div>
          {showCloseButton && !blocking && (
            <button
              type="button"
              onClick={onClose}
              className="-mr-1.5 rounded-(--kept-lg,2px) p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 bg-gray-50 px-6 py-3 quiet:bg-band">
            {footer}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
