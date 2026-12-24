/** Full-view state of the Explore tab, for the components below ExploreViewProvider. */

import { createContext, useContext } from 'react';

interface ExploreViewContextType {
  isFullView: boolean;
  toggleFullView: () => void;
  exitFullView: () => void;
}

export const ExploreViewContext = createContext<ExploreViewContextType | undefined>(undefined);

export function useExploreView() {
  const context = useContext(ExploreViewContext);
  if (!context) {
    throw new Error('useExploreView must be used within ExploreViewProvider');
  }
  return context;
}
