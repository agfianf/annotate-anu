/**
 * Analytics Panel Provider
 * Manages panel state and filter synchronization
 */

import React, { useCallback, useEffect, useState } from 'react';
import type {
  AnalyticsPanelContextValue,
  AnalyticsPanelState,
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
function getStorageKey(projectId: string): string {
  return `explore-analytics-panels-${projectId}`;
}

/**
 * Load state from localStorage
 * Filters out panels with invalid/removed types
 */
function loadState(projectId: string): Partial<AnalyticsPanelState> {
  try {
    const savedPanels = localStorage.getItem(getStorageKey(projectId));

    const rawPanels: PanelConfig[] = savedPanels ? JSON.parse(savedPanels) : [];

    // Filter out panels with invalid/removed types (e.g., deprecated panel types)
    const validPanels = rawPanels.filter((panel) => isPanelType(panel.type));

    return { panels: validPanels };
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
    activeTabId: loaded.panels?.[0]?.id || null,
    isVisible: (loaded.panels?.length || 0) > 0,
  };
}

/**
 * Save state to localStorage
 */
function saveState(projectId: string, panels: PanelConfig[]): void {
  try {
    localStorage.setItem(getStorageKey(projectId), JSON.stringify(panels));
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
    saveState(stored.projectId, stored.state.panels);
  }, [stored.projectId, stored.state.panels]);

  /**
   * Add a new panel
   */
  const addPanel = useCallback(
    (type: PanelType) => {
      setState((prev) => {
        const newPanel: PanelConfig = { id: generatePanelId(type), type };

        const newPanels = [...prev.panels, newPanel];

        return {
          ...prev,
          panels: newPanels,
          activeTabId: newPanel.id,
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
   * Set active tab 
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
