/** The boards of charts beside the gallery, one tab for each. */

import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronRight } from '@/components/ui/icons';
import { PanelStrip } from '@/components/ui/Panel';
import { tabClass } from '@/components/ui/tab-class';
import { useAnalyticsPanels } from '@/contexts/AnalyticsPanelContext';
import { cn } from '@/lib/utils';
import type { BoardProps, PanelType } from '@/types/analytics';
import { PANEL_REGISTRY } from './panelRegistry';
import { PanelSkeleton } from './PanelSkeleton';

const BOARDS = Object.values(PANEL_REGISTRY);

export function AnalyticsPanelContainer(props: Omit<BoardProps, 'isActive'>) {
  const { active, show, toggle } = useAnalyticsPanels();
  // A board nobody looked at is not there, so it asks for nothing. One behind another stays, so it keeps its place.
  const [seen, setSeen] = useState<PanelType[]>([active]);
  if (!seen.includes(active)) setSeen([...seen, active]);

  return (
    <div className="@container flex h-full min-w-0 flex-col overflow-hidden" role="region" aria-label="Analytics">
      <PanelStrip className="shrink-0 gap-4 pl-4 pr-2 sm:pl-4 sm:pr-2 @min-[560px]:gap-5 @min-[560px]:pl-5">
        <h2 className="type-column text-gray-600 @max-[440px]:sr-only">Analytics</h2>
        {BOARDS.map(({ type, name }) => (
          <button key={type} type="button" aria-pressed={type === active} onClick={() => show(type)} className={tabClass(type === active)}>
            {name}
          </button>
        ))}
        <Button variant="ghost" size="icon" className="ml-auto size-7 shrink-0" onClick={toggle} aria-label="Fold Analytics" title="Fold Analytics (G)">
          <ChevronRight />
        </Button>
      </PanelStrip>

      <div className="relative flex-1 overflow-hidden">
        {BOARDS.filter(({ type }) => seen.includes(type)).map(({ type, component: Board }) => (
          <div key={type} inert={type !== active} className={cn('@container absolute inset-0 overflow-y-auto overflow-x-hidden [overflow-anchor:none]', type === active ? 'z-10' : 'invisible')}>
            <Suspense fallback={<PanelSkeleton />}>
              <Board {...props} isActive={type === active} />
            </Suspense>
          </div>
        ))}
      </div>
    </div>
  );
}
