/** What panels of the overview can ask of the page around them. */

import { createContext, useContext } from 'react';

export interface OverviewActions {
  /** Shows the images of a job at the side. Looking never starts or changes it. */
  peekJob: (jobId: number) => void;
  readReadme: () => void;
}

const nothing = () => {};
export const OverviewContext = createContext<OverviewActions>({ peekJob: nothing, readReadme: nothing });
export const useOverview = () => useContext(OverviewContext);
