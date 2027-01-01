/** What stays of the filter panel when it is folded: a button that opens it, and one for each of its sections. */

import type { ComponentType } from 'react';
import { ChevronRight } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

export interface FoldedSection {
  title: string;
  icon: ComponentType<{ className?: string }>;
  /** How many labels, tags or groups it holds. */
  count?: number;
  /** How many of its filters are in use. */
  active: number;
}

interface FoldedSidebarProps {
  sections: FoldedSection[];
  /** Opens the panel, at a section if one is given. */
  onOpen: (section?: string) => void;
}

const withActive = (text: string, active: number) => (active > 0 ? `${text}, ${active} in use` : text);

export function FoldedSidebar({ sections, onOpen }: FoldedSidebarProps) {
  const active = sections.reduce((sum, section) => sum + section.active, 0);
  return (
    <nav aria-label="Filters, folded" className="flex min-h-0 w-[47px] flex-1 flex-col text-gray-600">
      <button
        type="button"
        onClick={() => onOpen()}
        aria-label={withActive('Open the filters', active)}
        title={withActive('Open the filters', active)}
        className="flex shrink-0 flex-col items-center gap-2 border-b border-rule bg-band py-3 transition-colors hover:bg-brand-50 hover:text-gray-900 focus-visible:-outline-offset-2"
      >
        <ChevronRight className="size-4" />
        <span className="text-xs font-medium text-gray-900 [writing-mode:vertical-rl]">Filters</span>
        {active > 0 && <span className="type-figure grid h-5 min-w-5 place-items-center rounded-xs bg-brand-600 px-1 text-white">{active}</span>}
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sections.map(({ title, icon: Icon, count, active: inUse }) => (
          <button
            key={title}
            type="button"
            onClick={() => onOpen(title)}
            aria-label={withActive(`Open ${title}`, inUse)}
            title={withActive(title, inUse)}
            className={cn('flex h-[52px] w-full flex-col items-center justify-center gap-[3px] transition-colors hover:bg-band focus-visible:-outline-offset-2', inUse > 0 ? 'text-brand-700' : 'hover:text-gray-900')}
          >
            <span className="relative">
              <Icon className="size-4" />
              {inUse > 0 && <span className="absolute -right-1 -top-1 size-2 rounded-full bg-brand-600 ring-2 ring-background" />}
            </span>
            {count !== undefined && <span className="type-figure">{count.toLocaleString()}</span>}
          </button>
        ))}
      </div>
    </nav>
  );
}
