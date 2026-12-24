/** What stays of the filter panel when it is folded: a button that opens it, and one for each of its sections. */

import { ChevronRight } from '@/components/ui/icons';
import type { IconComponent } from '@/components/ui/icon-factory';

export interface FoldedSection {
  title: string;
  icon: IconComponent;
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
    <nav aria-label="Filters, folded" className="flex min-h-0 w-[46px] flex-1 flex-col text-[11px]/3.5 font-medium text-gray-600">
      <button
        type="button"
        onClick={() => onOpen()}
        aria-label={withActive('Open the filters', active)}
        title={withActive('Open the filters', active)}
        className="group flex shrink-0 flex-col items-center gap-2 rounded-t-[11px] border-b border-gray-200 bg-brand-50 pb-3 pt-2.5 text-brand-900 transition-colors hover:bg-brand-100 focus-visible:-outline-offset-2"
      >
        <span className="grid size-[30px] place-items-center rounded-lg bg-white ring-1 ring-inset ring-brand-200 transition-shadow group-hover:ring-brand-400">
          <ChevronRight className="size-4" strokeWidth={2} />
        </span>
        <span className="text-[13px]/4 font-semibold [writing-mode:vertical-rl]">Filters</span>
        {active > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1 tabular-nums text-white">{active}</span>}
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sections.map(({ title, icon: Icon, count, active: inUse }) => (
          <button
            key={title}
            type="button"
            onClick={() => onOpen(title)}
            aria-label={withActive(`Open ${title}`, inUse)}
            title={withActive(title, inUse)}
            className={`flex h-[52px] w-full flex-col items-center justify-center gap-[3px] transition-colors focus-visible:-outline-offset-2 ${inUse > 0 ? 'text-brand-700 hover:bg-brand-50' : 'hover:bg-gray-100 hover:text-gray-900'}`}
          >
            <span className="relative">
              <Icon className="size-4" />
              {inUse > 0 && <span className="absolute -right-1 -top-1 size-2 rounded-full bg-brand-600 ring-2 ring-background" />}
            </span>
            {count !== undefined && <span className="tabular-nums">{count.toLocaleString()}</span>}
          </button>
        ))}
      </div>
    </nav>
  );
}
