/**
 * Analytics Panel Container
 * Main container for analytics panels, one tab for each
 * Optimized for stable rendering to prevent flickering during filter updates
 */

import { Suspense, memo, useMemo, useRef, useCallback, useLayoutEffect } from 'react';
import { motion } from 'framer-motion';
import { X } from '@/components/ui/icons';
import { useAnalyticsPanels } from '@/hooks/useAnalyticsPanels';
import { getPanelDefinition, isPanelType } from './panelRegistry';
import type { ExploreFilters } from '@/lib/data-management-client';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from './PanelSkeleton';

interface AnalyticsPanelContainerProps {
  projectId: string;
  filters: ExploreFilters;
  onFilterUpdate: (filters: Partial<ExploreFilters>) => void;
}

/**
 * Memoized panel renderer
 * Custom comparison: only re-render if projectId or panelType changes
 * Filter changes are handled internally by each panel's data hooks
 */
const MemoizedRenderPanel = memo(function MemoizedRenderPanel({
  panelType,
  projectId,
  filters,
  onFilterUpdate,
}: {
  panelType: string;
  projectId: string;
  filters: ExploreFilters;
  onFilterUpdate: (filters: Partial<ExploreFilters>) => void;
}) {
  // Safety check: if panel type is invalid/removed, return null
  if (!isPanelType(panelType)) {
    return null;
  }

  const PanelComponent = getPanelDefinition(panelType).component;

  return (
    <Suspense fallback={<PanelSkeleton />}>
      <PanelComponent
        projectId={projectId}
        filters={filters}
        onFilterUpdate={onFilterUpdate}
      />
    </Suspense>
  );
}, (prevProps, nextProps) => {
  // Custom comparison: only re-render if projectId or panelType changes
  // Filter changes don't require re-render since data hooks handle caching independently
  return (
    prevProps.projectId === nextProps.projectId &&
    prevProps.panelType === nextProps.panelType
  );
});

export const AnalyticsPanelContainer = memo(function AnalyticsPanelContainer({
  projectId,
  filters,
  onFilterUpdate,
}: AnalyticsPanelContainerProps) {
  const {
    panels: rawPanels,
    activeTabId,
    setActiveTab,
    removePanel,
  } = useAnalyticsPanels();

  const prefersReducedMotion = useReducedMotion();

  // Filter out panels with invalid/removed types (e.g., deprecated panel types)
  const panels = useMemo(() => {
    return rawPanels.filter((panel) => isPanelType(panel.type));
  }, [rawPanels]);

  // Stabilize onFilterUpdate callback to prevent unnecessary re-renders
  const onFilterUpdateRef = useRef(onFilterUpdate);
  useLayoutEffect(() => {
    onFilterUpdateRef.current = onFilterUpdate;
  });
  const stableOnFilterUpdate = useCallback(
    (updates: Partial<ExploreFilters>) => onFilterUpdateRef.current(updates),
    []
  );

  if (panels.length === 0) {
    return null;
  }

  const activePanelId = activeTabId || panels[0]?.id;

  return (
    <motion.div
      initial={prefersReducedMotion ? {} : { opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: prefersReducedMotion ? 0.01 : 0.25 }}
      className="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl bg-white"
      role="region"
      aria-label="Charts"
    >
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3 pt-2 scrollbar-none">
        {panels.map((panel) => {
          const { name } = getPanelDefinition(panel.type);
          const isActive = panel.id === activePanelId;
          return (
            <div key={panel.id} className={cn('flex shrink-0 items-center rounded-lg', isActive && 'bg-gray-100')}>
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveTab(panel.id)}
                className={cn('whitespace-nowrap rounded-lg py-1.5 pl-2.5 pr-1 text-sm font-semibold transition-colors', isActive ? 'text-gray-900' : 'text-gray-600 hover:text-gray-900')}
              >
                {name}
              </button>
              <button
                type="button"
                onClick={() => removePanel(panel.id)}
                aria-label={`Close ${name}`}
                title="Close"
                className="mr-1 rounded p-1 text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Closed panels stay mounted, so they keep their place and their open tab */}
      <div className="relative flex-1 overflow-hidden">
        {panels.map((panel) => (
          <div key={panel.id} inert={panel.id !== activePanelId} className={cn('absolute inset-0 overflow-auto', panel.id === activePanelId ? 'z-10' : 'invisible')}>
            <MemoizedRenderPanel panelType={panel.type} projectId={projectId} filters={filters} onFilterUpdate={stableOnFilterUpdate} />
          </div>
        ))}
      </div>
    </motion.div>
  );
});
