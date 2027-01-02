/** Who did what in the project, day by day. */

import { useState } from 'react';
import { OverviewContext, useOverview } from '../actions';
import type { PanelProps } from '../panel';
import { HistoryList } from './HistoryList';
import { HistorySheet } from './HistorySheet';

/** Only who annotates looks for their own work first. */
const hasYours = (role: PanelProps['project']['user_role']) => role === 'annotator';

export const HistoryPanel = ({ project }: PanelProps) => <HistoryList projectId={project.id} hasYours={hasYours(project.user_role)} className="max-h-[332px]" />;

export function HistoryEnd({ project }: PanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const overview = useOverview();
  // The look at a job has the same place at the side
  const peekJob = (jobId: number) => {
    setIsOpen(false);
    overview.peekJob(jobId);
  };
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setIsOpen(true)} className="whitespace-nowrap text-sm font-medium text-brand-700 hover:underline">
        Show all
      </button>
      {isOpen && (
        <HistorySheet onClose={() => setIsOpen(false)}>
          <OverviewContext value={{ ...overview, peekJob }}>
            <HistoryList projectId={project.id} hasYours={hasYours(project.user_role)} className="min-h-0 flex-1" />
          </OverviewContext>
        </HistorySheet>
      )}
    </>
  );
}
