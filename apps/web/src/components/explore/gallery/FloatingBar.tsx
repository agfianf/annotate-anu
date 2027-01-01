import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The dark bar over the lower edge of the gallery, with what can be done now. */
export function FloatingBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-4 z-30 flex justify-center">
      <div role="region" aria-label={label} className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-xs bg-primary p-[7px] pl-4 text-sm text-primary-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none">
        {children}
      </div>
    </div>
  );
}

interface BarButtonProps {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  /** The one that this bar is there for. */
  isMain?: boolean;
  'aria-label'?: string;
  children: ReactNode;
}

export function BarButton({ isMain, children, ...button }: BarButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-xs px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
        isMain ? 'bg-primary-foreground text-primary enabled:hover:bg-primary-foreground/85' : 'enabled:hover:bg-primary-foreground/15'
      )}
      {...button}
    >
      {children}
    </button>
  );
}

export const BarRule = () => <span aria-hidden="true" className="mx-1 h-5 w-px bg-primary-foreground/25" />;
/** A key that does the same as a button. */
export const BarKey = ({ children }: { children: ReactNode }) => <kbd className="font-mono text-[11px] font-normal opacity-60">{children}</kbd>;
