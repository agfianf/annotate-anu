/** Keeps in this browser which boards of charts are open in each project. */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { closeTab, openTab, readTabs, writeTabs, type PanelTabs } from '@/components/analytics/panel-tabs';
import { isPanelType } from '@/components/analytics/panelRegistry';
import type { PanelType } from '@/types/analytics';
import { AnalyticsPanelContext } from './AnalyticsPanelContext';

const storageKey = (projectId: string) => `explore-analytics-panels-${projectId}`;

function load(projectId: string): PanelTabs {
  try {
    return readTabs(localStorage.getItem(storageKey(projectId)), isPanelType);
  } catch {
    // A browser that keeps nothing
    return { open: [], active: null };
  }
}

export function AnalyticsPanelProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  // The state remembers which project it belongs to, so that the boards of one project are never saved under another's key when the project changes.
  const [stored, setStored] = useState(() => ({ projectId, tabs: load(projectId) }));
  if (stored.projectId !== projectId) setStored({ projectId, tabs: load(projectId) });
  const { tabs } = stored;

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(stored.projectId), writeTabs(stored.tabs));
    } catch {
      // They are open until the page closes
    }
  }, [stored]);

  const value = useMemo(() => {
    const change = (by: (tabs: PanelTabs, type: PanelType) => PanelTabs) => (type: PanelType) => setStored((now) => ({ ...now, tabs: by(now.tabs, type) }));
    return { ...tabs, show: change(openTab), close: change(closeTab) };
  }, [tabs]);

  return <AnalyticsPanelContext value={value}>{children}</AnalyticsPanelContext>;
}
