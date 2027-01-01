/** The boards of charts that are open beside the gallery, for the components below AnalyticsPanelProvider. */

import { createContext, useContext } from 'react';
import type { PanelTabs } from '@/components/analytics/panel-tabs';
import type { PanelType } from '@/types/analytics';

interface AnalyticsPanels extends PanelTabs {
  /** Opens a board and goes to it. */
  show: (type: PanelType) => void;
  close: (type: PanelType) => void;
}

export const AnalyticsPanelContext = createContext<AnalyticsPanels | null>(null);

export function useAnalyticsPanels(): AnalyticsPanels {
  const context = useContext(AnalyticsPanelContext);
  if (!context) throw new Error('useAnalyticsPanels must be used within AnalyticsPanelProvider');
  return context;
}
