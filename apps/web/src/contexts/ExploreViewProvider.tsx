/**
 * Explore View Context
 * Manages full-view state for the Explore tab using URL parameters
 */

import type { ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ExploreViewContext } from './ExploreViewContext';

export function ExploreViewProvider({ children }: { children: ReactNode }) {
  const search = useSearch({ strict: false }) as { fullview?: boolean; [key: string]: unknown };
  const navigate = useNavigate();
  const isFullView = search.fullview === true;

  const setFullView = (fullview: true | undefined) => {
    // The router drops a parameter that is undefined from the address.
    navigate({ to: '.', search: (prev) => ({ ...prev, fullview }) });
  };
  const toggleFullView = () => setFullView(isFullView ? undefined : true);
  const exitFullView = () => setFullView(undefined);

  return (
    <ExploreViewContext.Provider value={{ isFullView, toggleFullView, exitFullView }}>
      {children}
    </ExploreViewContext.Provider>
  );
}
