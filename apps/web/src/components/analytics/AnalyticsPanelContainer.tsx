/** The boards of charts beside the gallery, one tab for each. */

import { Suspense, useEffect, useRef } from 'react';
import { X } from '@/components/ui/icons';
import { PanelStrip } from '@/components/ui/Panel';
import { tabClass } from '@/components/ui/tab-class';
import { useAnalyticsPanels } from '@/contexts/AnalyticsPanelContext';
import { cn } from '@/lib/utils';
import type { BoardProps } from '@/types/analytics';
import { PANEL_REGISTRY } from './panelRegistry';
import { PanelSkeleton } from './PanelSkeleton';

export function AnalyticsPanelContainer(props: Omit<BoardProps, 'isActive'>) {
  const { open, active, show, close } = useAnalyticsPanels();
  const tabs = useRef<HTMLDivElement>(null);

  // "Add chart" can go to a tab that is out of sight
  useEffect(() => {
    tabs.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-white" role="region" aria-label="Charts">
      <div ref={tabs} className="shrink-0">
        <PanelStrip className="overflow-x-auto [scrollbar-width:none]">
          {open.map((type) => {
            const { name } = PANEL_REGISTRY[type];
            return (
              <div key={type} className="flex h-full shrink-0 items-center gap-1">
                <button type="button" aria-pressed={type === active} onClick={() => show(type)} className={tabClass(type === active)}>
                  {name}
                </button>
                <button
                  type="button"
                  onClick={() => close(type)}
                  aria-label={`Close ${name}`}
                  title="Close"
                  className="rounded-xs p-1 text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900 focus-visible:-outline-offset-2"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}
        </PanelStrip>
      </div>

      {/* A board behind another stays mounted, so it keeps its place */}
      <div className="relative flex-1 overflow-hidden">
        {open.map((type) => {
          const { component: Board } = PANEL_REGISTRY[type];
          return (
            <div key={type} inert={type !== active} className={cn('absolute inset-0 overflow-y-auto overflow-x-hidden', type === active ? 'z-10' : 'invisible')}>
              <Suspense fallback={<PanelSkeleton />}>
                <Board {...props} isActive={type === active} />
              </Suspense>
            </div>
          );
        })}
      </div>
    </div>
  );
}
