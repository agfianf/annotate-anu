/** The analytics panels of the Explore tab, for the components below AnalyticsPanelProvider. */

import { createContext, useContext } from 'react';
import type { AnalyticsPanelContextValue } from '@/types/analytics';

export const AnalyticsPanelContext = createContext<AnalyticsPanelContextValue | null>(null);

export function useAnalyticsPanelContext(): AnalyticsPanelContextValue {
  const context = useContext(AnalyticsPanelContext);
  if (!context) {
    throw new Error(
      'useAnalyticsPanelContext must be used within AnalyticsPanelProvider'
    );
  }
  return context;
}
