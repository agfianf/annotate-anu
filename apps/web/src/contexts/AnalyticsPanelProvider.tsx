/**
 * Analytics Panel Provider
 * Manages panel state, layout, and filter synchronization
 */

import React, { useCallback, useEffect, useState } from 'react';
import type {
  AnalyticsPanelContextValue,
  AnalyticsPanelState,
  LayoutMode,
  PanelConfig,
  PanelType,
} from '@/types/analytics';
import type { ExploreFilters } from '@/lib/data-management-client';
import { isPanelType } from '@/components/analytics/panelRegistry';
import { AnalyticsPanelContext } from './AnalyticsPanelContext';

interface AnalyticsPanelProviderProps {
  children: React.ReactNode;
  projectId: string;
  onFilterUpdate?: (filters: Partial<ExploreFilters>) => void;
}

/**
 * Generate unique panel ID
 */
function generatePanelId(type: PanelType): string {
  return `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Get localStorage key for project
 */
function getStorageKey(projectId: string, key: 'panels' | 'layout'): string {
  return `explore-analytics-${key}-${projectId}`;
}

/**
 * Load state from localStorage
 * Filters out panels with invalid/removed types
 */
function loadState(projectId: string): Partial<AnalyticsPanelState> {
  try {
    const panelsKey = getStorageKey(projectId, 'panels');
    const layoutKey = getStorageKey(projectId, 'layout');

    const savedPanels = localStorage.getItem(panelsKey);
    const savedLayout = localStorage.getItem(layoutKey);

    const rawPanels: PanelConfig[] = savedPanels ? JSON.parse(savedPanels) : [];

    // Filter out panels with invalid/removed types (e.g., deprecated panel types)
    const validPanels = rawPanels.filter((panel) => isPanelType(panel.type));

    return {
      panels: validPanels,
      layoutMode: savedLayout ? (JSON.parse(savedLayout) as LayoutMode) : 'tabs',
    };
  } catch (error) {
    console.error('Failed to load analytics panel state:', error);
    return {};
  }
}

/** The panels of a project as they were last left. */
function initialState(projectId: string): AnalyticsPanelState {
  const loaded = loadState(projectId);
  return {
    panels: loaded.panels || [],
    layoutMode: loaded.layoutMode || 'tabs',
    activeTabId: loaded.panels?.[0]?.id || null,
    isVisible: (loaded.panels?.length || 0) > 0,
  };
}

/**
 * Save state to localStorage
 */
function saveState(
  projectId: string,
  panels: PanelConfig[],
  layoutMode: LayoutMode
): void {
  try {
    const panelsKey = getStorageKey(projectId, 'panels');
    const layoutKey = getStorageKey(projectId, 'layout');

    localStorage.setItem(panelsKey, JSON.stringify(panels));
    localStorage.setItem(layoutKey, JSON.stringify(layoutMode));
  } catch (error) {
    console.error('Failed to save analytics panel state:', error);
  }
}

export function AnalyticsPanelProvider({
  children,
  projectId,
  onFilterUpdate,
}: AnalyticsPanelProviderProps) {
  // The state remembers which project it belongs to, so that the panels of one project are never
  // saved under another's key when the project changes.
  const [stored, setStored] = useState(() => ({ projectId, state: initialState(projectId) }));
  if (stored.projectId !== projectId) {
    setStored({ projectId, state: initialState(projectId) });
  }
  const { state } = stored;

  const setState = useCallback(
    (update: (prev: AnalyticsPanelState) => AnalyticsPanelState) => {
      setStored((prev) => ({ projectId: prev.projectId, state: update(prev.state) }));
    },
    []
  );

  // Save to localStorage when state changes
  useEffect(() => {
    saveState(stored.projectId, stored.state.panels, stored.state.layoutMode);
  }, [stored.projectId, stored.state.panels, stored.state.layoutMode]);

  /**
   * Add a new panel
   */
  const addPanel = useCallback(
    (type: PanelType, mode: 'tab' | 'stack' = 'tab') => {
      setState((prev) => {
        const newPanel: PanelConfig = {
          id: generatePanelId(type),
          type,
          position: {
            row: mode === 'stack' ? prev.panels.length : 0,
            col: 0,
          },
        };

        const newPanels = [...prev.panels, newPanel];

        return {
          ...prev,
          panels: newPanels,
          activeTabId: mode === 'tab' ? newPanel.id : prev.activeTabId,
          isVisible: true,
        };
      });
    },
    [setState]
  );

  /**
   * Remove a panel
   */
  const removePanel = useCallback((id: string) => {
    setState((prev) => {
      const newPanels = prev.panels.filter((p) => p.id !== id);

      // If removing active tab, select first remaining panel
      let newActiveTabId = prev.activeTabId;
      if (prev.activeTabId === id) {
        newActiveTabId = newPanels[0]?.id || null;
      }

      return {
        ...prev,
        panels: newPanels,
        activeTabId: newActiveTabId,
        isVisible: newPanels.length > 0,
      };
    });
  }, [setState]);

  /**
   * Set layout mode (tabs or stacked)
   */
  const setLayoutMode = useCallback((mode: LayoutMode) => {
    setState((prev) => ({
      ...prev,
      layoutMode: mode,
    }));
  }, [setState]);

  /**
   * Set active tab (for tab mode)
   */
  const setActiveTab = useCallback((id: string | null) => {
    setState((prev) => ({
      ...prev,
      activeTabId: id,
    }));
  }, [setState]);

  /**
   * Update filters (propagate to parent via callback)
   */
  const updateFilters = useCallback(
    (filters: Partial<ExploreFilters>) => {
      onFilterUpdate?.(filters);
    },
    [onFilterUpdate]
  );

  /**
   * Toggle panel visibility
   */
  const toggleVisibility = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isVisible: !prev.isVisible,
    }));
  }, [setState]);

  const value: AnalyticsPanelContextValue = {
    state,
    addPanel,
    removePanel,
    setLayoutMode,
    setActiveTab,
    updateFilters,
    toggleVisibility,
  };

  return (
    <AnalyticsPanelContext.Provider value={value}>
      {children}
    </AnalyticsPanelContext.Provider>
  );
}
