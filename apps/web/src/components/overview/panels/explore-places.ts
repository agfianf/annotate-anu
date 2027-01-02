/** Where the panels lead: Explore with a filter, or with its charts open. */

import { writeTabs } from '@/components/analytics/panel-tabs';
import { encodeExploreView } from '@/hooks/useExploreUrlSync';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { PanelType } from '@/types/analytics';

export const explorePlace = (projectId: number, filters: ImageFilterContract = {}) =>
  ({ to: '/dashboard/projects/$projectId', params: { projectId: String(projectId) }, search: { tab: 'explore', view: encodeExploreView({ filters }) } }) as const;

/** Explore opens its charts as they were, which the browser keeps under this name (see `AnalyticsPanelProvider`). Writing it before going there opens them at the board that is meant. */
export function openChartsAt(projectId: number, board: PanelType): void {
  try {
    localStorage.setItem(`explore-analytics-panels-${projectId}`, writeTabs({ isOpen: true, active: board }));
  } catch {
    // Explore opens with its charts folded
  }
}
