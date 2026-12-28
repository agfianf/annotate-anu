import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  title: ReactNode;
  /** A short line above the title: how many there are, or what the page belongs to. */
  small?: ReactNode;
  /** A sentence about the page, below the bar. */
  description?: ReactNode;
  /** A back link, placed before the title. */
  back?: ReactNode;
  /** Sections of the page, next to the title; in a row of their own where there is no room. */
  tabs?: ReactNode;
  /** Actions on the right, the main one last. */
  children?: ReactNode;
  /** For a page that fills the window: the bar does too, instead of ending where lists and forms do. */
  isWide?: boolean;
}

/** The bar on top of a page: 69 px, like the one of the annotation page. It stays in sight on a wide window. Its title starts 16 px from the edge, and so does what stands below it: rows, cards and the first field of a toolbar. */
export function PageHeader({ title, small, description, back, tabs, children, isWide }: PageHeaderProps) {
  return (
    <>
      <header className="page-bar border-b border-gray-200 bg-white lg:sticky lg:top-0 lg:z-30 lg:h-[69px]">
        <div className={cn('flex min-h-[68px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 lg:h-full lg:flex-nowrap lg:py-0', !isWide && 'page-frame')}>
          {back}
          <div className="min-w-0 max-lg:flex-1 max-lg:basis-32">
            {small && <p className="truncate text-xs leading-4 text-gray-600">{small}</p>}
            <h1 title={typeof title === 'string' ? title : undefined} className="truncate text-base font-semibold leading-[21px] text-gray-900">
              {title}
            </h1>
          </div>
          {tabs && <div className="min-w-0 max-lg:order-last max-lg:w-full lg:ml-2 lg:shrink-0">{tabs}</div>}
          {children && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
        </div>
      </header>
      {description && <p className={cn('px-4 pt-4 text-sm text-gray-600', !isWide && 'page-frame')}>{description}</p>}
    </>
  );
}

/** What stands below the bar, for pages that do not fill the window with a list or a gallery. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="page-frame">
      <div className={cn('p-4', className)}>{children}</div>
    </div>
  );
}
