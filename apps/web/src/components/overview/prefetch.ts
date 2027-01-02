/** Starts everything the overview reads before it is drawn, all at once: the server is far away, and one after the other each round would be waited for. */

import type { QueryClient } from '@tanstack/react-query';
import { objectsByDayQuery, overviewJobsQuery, overviewObjectsQuery, boardQuery, noteQuery, paceQuery, peopleQuery, versionsNowQuery } from '@/lib/overview-client';
import { projectQuery } from '@/lib/queries';
import { savedPanels } from './usual-boards';

type Read = (client: QueryClient, projectId: string) => Promise<unknown>;
const jobs: Read = (client, id) => client.prefetchQuery(overviewJobsQuery(id));
const objects: Read = (client, id) => client.prefetchQuery(overviewObjectsQuery(id));
const days: Read = (client, id) => client.prefetchQuery(objectsByDayQuery(id));

/** By panel. Not the one that needs a look: reading it can start work on the server, and this runs when the pointer only passes a link. */
const READS: Record<string, Read> = {
  jobs, latest: jobs, mine: jobs, wait: jobs,
  labels: objects, perimg: objects, by: objects, pair: objects,
  days, mydays: days,
  note: (client, id) => client.prefetchQuery(noteQuery(id)),
  pace: (client, id) => client.prefetchQuery(paceQuery(id)),
  people: (client, id) => client.prefetchQuery(peopleQuery(id)),
  versions: (client, id) => client.prefetchQuery(versionsNowQuery(id)),
};

export function prefetchOverview(client: QueryClient, projectId: string) {
  // By itself: the code of all panels is large, and what every page loads has this file
  void import('./panels').then(({ PANELS }) => Promise.all(PANELS.map(({ Body }) => (Body as { preload?: () => Promise<unknown> }).preload?.()))).catch(() => {});
  const project = client.getQueryData(projectQuery(projectId).queryKey);
  const board = client.getQueryData(boardQuery(projectId).queryKey);
  void client.prefetchQuery(boardQuery(projectId));
  // The greeting needs one of these. Before the first visit nobody knows the panels, and most boards have those with the objects.
  const reads = new Set<Read>([jobs]);
  if (project?.user_role === 'viewer') reads.add(READS.versions);
  if (project && board) for (const { id } of savedPanels(board, project.user_role)) if (READS[id]) reads.add(READS[id]);
  if (!project || !board) reads.add(objects).add(READS.versions);
  for (const read of reads) void read(client, projectId);
}
