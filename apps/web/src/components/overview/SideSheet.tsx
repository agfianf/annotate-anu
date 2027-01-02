/** A side panel over the page, for a look at something without leaving it. The page behind it stays where it was. */

import { AnimatePresence, motion } from 'framer-motion';
import { useRef, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { SidePanel } from '@/components/ui/SidePanel';
import { useDialog } from '@/hooks/useDialog';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { ANIMATION_TIMINGS, EASINGS } from '@/lib/motion-config';
import { cn } from '@/lib/utils';

type SideSheetProps = ComponentProps<typeof SidePanel> & { onClose: () => void; isNarrow?: boolean };

export function SideSheet({ isOpen, ...props }: SideSheetProps & { isOpen: boolean }) {
  return createPortal(<AnimatePresence>{isOpen && <Sheet {...props} />}</AnimatePresence>, document.body);
}

function Sheet({ isNarrow, className, ...props }: SideSheetProps) {
  const isStill = useReducedMotion();
  const sheet = useRef<HTMLDivElement>(null);
  useDialog(sheet, true, props.onClose);
  const aside = isStill ? {} : { x: 24 };
  return (
    <motion.div
      className="fixed inset-0 z-50 bg-gray-900/40 dark:bg-black/60"
      onMouseDown={(event) => event.target === event.currentTarget && props.onClose()}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: ANIMATION_TIMINGS.quick, ease: EASINGS.easeOut } }}
      exit={{ opacity: 0, transition: { duration: 0.14, ease: EASINGS.easeIn } }}
    >
      <motion.div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        tabIndex={-1}
        className={cn('ml-auto h-full w-full bg-white shadow-2xl outline-none', isNarrow ? 'max-w-[380px]' : 'max-w-[640px]')}
        initial={aside}
        animate={{ x: 0, transition: { duration: ANIMATION_TIMINGS.quick, ease: EASINGS.easeOut } }}
        exit={{ ...aside, transition: { duration: 0.14, ease: EASINGS.easeIn } }}
      >
        <SidePanel {...props} className={cn('h-full max-lg:static lg:static lg:h-full lg:w-full lg:border-l-0', className)} />
      </motion.div>
    </motion.div>
  );
}
