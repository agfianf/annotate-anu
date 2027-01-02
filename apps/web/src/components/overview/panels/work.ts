/** The panels about the work: jobs, people, history and versions. */

import { isMaintainer, type PanelKind } from '../panel';
import { DaysPanel, MyDaysPanel } from './DaysPanel';
import { HistoryEnd, HistoryPanel } from './HistoryPanel';
import { JobsMapEnd, JobsMapPanel } from './JobsMapPanel';
import { LatestJobsPanel } from './LatestJobsPanel';
import { MyJobsPanel } from './MyJobsPanel';
import { PaceEnd, PacePanel } from './PacePanel';
import { PeopleEnd, PeoplePanel } from './PeoplePanel';
import { VersionsEnd, VersionsPanel } from './VersionsPanel';
import { WaitingToReviewPanel } from './WaitingToReviewPanel';

const mayAnnotate: PanelKind['isFor'] = (role) => role !== 'viewer';

export const WORK_PANELS: PanelKind[] = [
  { id: 'jobs', title: 'Jobs', group: 'Work', span: 8, sketch: [9, 8, 6, 3, 1], Body: JobsMapPanel, End: JobsMapEnd },
  { id: 'latest', title: 'Latest jobs', group: 'Work', span: 4, sketch: [6, 8, 4], Body: LatestJobsPanel },
  { id: 'mine', title: 'Your jobs', group: 'Work', span: 7, sketch: [9, 6, 9], isFor: mayAnnotate, Body: MyJobsPanel },
  { id: 'wait', title: 'Waiting for review', group: 'Work', span: 5, sketch: [2, 4, 4], isFor: isMaintainer, Body: WaitingToReviewPanel },
  { id: 'history', title: 'History', group: 'Work', span: 7, sketch: [3, 7, 4, 8, 5], Body: HistoryPanel, End: HistoryEnd },
  { id: 'pace', title: 'Pace', group: 'Work', span: 5, sketch: [2, 3, 5, 6, 8], Body: PacePanel, End: PaceEnd },
  { id: 'versions', title: 'Versions', group: 'Work', span: 12, sketch: [2, 5, 8], Body: VersionsPanel, End: VersionsEnd },
  { id: 'people', title: 'Who is working', group: 'People', span: 5, sketch: [7, 5, 6, 2, 1], isFor: isMaintainer, Body: PeoplePanel, End: PeopleEnd },
  { id: 'days', title: 'Objects by day', group: 'People', span: 5, sketch: [4, 7, 2, 8, 6], Body: DaysPanel },
  { id: 'mydays', title: 'Your objects by day', group: 'People', span: 5, sketch: [4, 7, 2, 8, 6], isFor: mayAnnotate, Body: MyDaysPanel },
];
