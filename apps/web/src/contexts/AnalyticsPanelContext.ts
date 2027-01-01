/** Whether the charts beside the gallery are open and at which board, for the components below AnalyticsPanelProvider. */

import { createContext, useContext } from 'react';
import type { PanelTabs } from '@/components/analytics/panel-tabs';
import type { PanelType } from '@/types/analytics';

interface AnalyticsPanels extends PanelTabs {
  /** Opens the charts at a board. */
  show: (type: PanelType) => void;
  /** Opens them where they were, or folds them. */
  toggle: () => void;
}

export const AnalyticsPanelContext = createContext<AnalyticsPanels | null>(null);

export function useAnalyticsPanels(): AnalyticsPanels {
  const context = useContext(AnalyticsPanelContext);
  if (!context) throw new Error('useAnalyticsPanels must be used within AnalyticsPanelProvider');
  return context;
}

const TOGGLE = 'toggle-analytics';

/** The same for what stands above the provider, such as the keys of the page. */
export const toggleAnalytics = () => void window.dispatchEvent(new Event(TOGGLE));

export function onToggleAnalytics(listen: () => void): () => void {
  window.addEventListener(TOGGLE, listen);
  return () => window.removeEventListener(TOGGLE, listen);
}
