/** What stays of the charts when they are folded: a button that opens them, and one for each board. As the strip of the filters on the other side. */

import { ChevronLeft } from '@/components/ui/icons';
import type { PanelType } from '@/types/analytics';
import { PANEL_REGISTRY } from './panelRegistry';

export function FoldedAnalytics({ onOpen, onShow }: { onOpen: () => void; onShow: (type: PanelType) => void }) {
  return (
    <nav aria-label="Analytics, folded" className="grid-paper flex h-full w-[47px] flex-col text-gray-600">
      <button
        type="button"
        onClick={onOpen}
        aria-label="Open Analytics"
        title="Charts of the images, objects and annotations (G)"
        className="flex shrink-0 flex-col items-center gap-2 border-b border-rule bg-band py-3 transition-colors hover:bg-brand-50 hover:text-gray-900 focus-visible:-outline-offset-2"
      >
        <ChevronLeft className="size-4" />
        <span className="text-xs font-medium text-gray-900 [writing-mode:vertical-rl]">Analytics</span>
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {Object.values(PANEL_REGISTRY).map(({ type, name, description, icon: Icon }) => (
          <button
            key={type}
            type="button"
            onClick={() => onShow(type)}
            aria-label={`Open Analytics at ${name}`}
            title={description}
            className="flex w-full flex-col items-center gap-2 border-b border-rule py-3 transition-colors hover:bg-band hover:text-gray-900 focus-visible:-outline-offset-2"
          >
            <Icon className="size-4" />
            <span className="text-xs [writing-mode:vertical-rl]">{name}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
