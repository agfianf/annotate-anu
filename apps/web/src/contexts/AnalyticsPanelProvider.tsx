/** Keeps in this browser whether the charts of each project are open and at which board, and brings the one to the front that fits the gallery. */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AT_FIRST, followGallery, openTab, readTabs, toggleTabs, writeTabs, type PanelTabs } from '@/components/analytics/panel-tabs';
import { isPanelType } from '@/components/analytics/panelRegistry';
import type { PanelType } from '@/types/analytics';
import { AnalyticsPanelContext, onToggleAnalytics } from './AnalyticsPanelContext';

const storageKey = (projectId: string) => `explore-analytics-panels-${projectId}`;

function load(projectId: string): PanelTabs {
  try {
    return readTabs(localStorage.getItem(storageKey(projectId)), isPanelType);
  } catch {
    // A browser that keeps nothing
    return AT_FIRST;
  }
}

export function AnalyticsPanelProvider({ projectId, isObjects, children }: { projectId: string; isObjects: boolean; children: ReactNode }) {
  // The state remembers which project it belongs to, so that the boards of one project are never saved under another's key when the project changes.
  const [stored, setStored] = useState(() => ({ projectId, isObjects, tabs: followGallery(load(projectId), isObjects) }));
  if (stored.projectId !== projectId || stored.isObjects !== isObjects) {
    setStored({ projectId, isObjects, tabs: followGallery(stored.projectId === projectId ? stored.tabs : load(projectId), isObjects) });
  }
  const { tabs } = stored;

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(stored.projectId), writeTabs(stored.tabs));
    } catch {
      // They are open until the page closes
    }
  }, [stored]);

  const show = useCallback((type: PanelType) => setStored((now) => ({ ...now, tabs: openTab(now.tabs, type) })), []);
  const toggle = useCallback(() => setStored((now) => ({ ...now, tabs: toggleTabs(now.tabs) })), []);
  useEffect(() => onToggleAnalytics(toggle), [toggle]);

  const value = useMemo(() => ({ ...tabs, show, toggle }), [tabs, show, toggle]);
  return <AnalyticsPanelContext value={value}>{children}</AnalyticsPanelContext>;
}
