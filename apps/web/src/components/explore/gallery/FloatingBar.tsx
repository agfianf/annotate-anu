import type { ReactNode } from 'react';
import { X } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

interface FloatingBarProps {
  label: string;
  /** What the buttons are about, such as how many images are selected. */
  lead: ReactNode;
  leadTitle?: string;
  /** The colour that the chosen images have in the gallery. */
  tone?: 'chosen' | 'fix';
  onClose: () => void;
  closeLabel: string;
  children: ReactNode;
}

/** The bar over the lower edge of the gallery, with what can be done now. It lies on pictures of any colour, so it has a light ground, a strong edge and a coloured head. */
export function FloatingBar({ label, lead, leadTitle, tone = 'chosen', onClose, closeLabel, children }: FloatingBarProps) {
  const isFix = tone === 'fix';
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-5 z-30 flex justify-center">
      <div
        role="region"
        aria-label={label}
        className={cn(
          'pointer-events-auto relative flex max-w-full flex-wrap items-stretch rounded-xs border-2 bg-white text-sm text-gray-900 shadow-[0_10px_36px_rgb(0_0_0/0.5)] ring-2 ring-white/80 animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none',
          isFix ? 'border-red-600' : 'border-brand-600'
        )}
      >
        <p title={leadTitle} className={cn('flex min-h-11 items-center px-4 font-semibold tabular-nums text-white max-sm:w-full', isFix ? 'bg-red-600' : 'bg-brand-600')}>{lead}</p>
        <div className="flex flex-wrap items-center gap-1.5 p-1.5">
          {children}
          {/* On a phone the head has a row of its own, with room at its end */}
          <BarButton onClick={onClose} title={`${closeLabel} (Esc)`} aria-label={closeLabel} className="max-sm:absolute max-sm:right-1.5 max-sm:top-1.5 max-sm:text-white max-sm:focus-visible:outline-white"><X /></BarButton>
        </div>
      </div>
    </div>
  );
}

const TONES = {
  work: 'bg-primary text-primary-foreground enabled:hover:bg-primary-hover',
  good: 'bg-success-600 text-white enabled:hover:bg-success-700',
  fix: 'bg-red-600 text-white enabled:hover:bg-red-700',
  tag: 'bg-brand-50 text-brand-800 enabled:hover:bg-brand-100',
  model: 'bg-violet-100 text-violet-900 enabled:hover:bg-violet-200',
  plain: 'text-gray-700 enabled:hover:bg-tint/8 enabled:hover:text-gray-900',
};

interface BarButtonProps {
  onClick: () => void;
  /** The pointer or the focus came to it, so that what it needs can be asked for already. */
  onPointerEnter?: () => void;
  onFocus?: () => void;
  disabled?: boolean;
  title?: string;
  /** What the action is about: the work on the annotations, a verdict, tags, or a model. */
  tone?: keyof typeof TONES;
  'aria-label'?: string;
  className?: string;
  children: ReactNode;
}

export function BarButton({ tone = 'plain', className, children, ...button }: BarButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-xs px-2.5 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:bg-transparent disabled:text-gray-500 [&_svg]:size-4 [&_svg]:shrink-0',
        TONES[tone],
        className
      )}
      {...button}
    >
      {children}
    </button>
  );
}

export const BarRule = () => <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-rule" />;
/** A key that does the same as a button. */
export const BarKey = ({ children }: { children: ReactNode }) => <kbd className="font-mono text-[11px] font-normal opacity-75">{children}</kbd>;
