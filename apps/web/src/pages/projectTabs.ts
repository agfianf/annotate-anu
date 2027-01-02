/** The tabs of the project page. Only one is mounted at a time, so each is its own chunk. */

import type { QueryClient } from '@tanstack/react-query';
import { lazyRouteComponent } from '@tanstack/react-router';
import type { ProjectTabId } from '@/lib/project-tabs';
import { prefetchOverview } from '@/components/overview/prefetch';
import { prefetchExplore } from '@/lib/explore-queries';

export const ProjectOverviewTab = lazyRouteComponent(() => import('@/components/overview/OverviewTab'));
export const ProjectReadmeTab = lazyRouteComponent(() => import('@/components/ProjectReadmeTab'));
export const ProjectTasksTab = lazyRouteComponent(() => import('@/components/ProjectTasksTab'));
export const ProjectConfigurationTab = lazyRouteComponent(() => import('@/components/ProjectConfigurationTab'));
export const ProjectVersionsTab = lazyRouteComponent(() => import('@/components/ProjectVersionsTab'));
export const ProjectExploreTab = lazyRouteComponent(() => import('@/components/ProjectExploreTab'));
export const ProjectAutoLabelTab = lazyRouteComponent(() => import('@/components/ProjectAutoLabelTab'));

const TABS = {
  overview: ProjectOverviewTab,
  readme: ProjectReadmeTab,
  tasks: ProjectTasksTab,
  configuration: ProjectConfigurationTab,
  versions: ProjectVersionsTab,
  explore: ProjectExploreTab,
  'auto-label': ProjectAutoLabelTab,
};

/**
 * Load a tab before it is shown. The route waits for this next to its own chunk: a tab that suspends after the page frame appeared is held back by React for 300 ms, since it spaces out the reveals of nested placeholders.
 */
export const preloadProjectTab = async (tab: ProjectTabId = 'overview') => {
  await TABS[tab].preload?.();
};

/** The same with what the tab reads. Explore and the overview ask for the most; the others start with the project and its tasks, which the page has. */
export const prefetchProjectTab = (client: QueryClient, projectId: string, tab: ProjectTabId = 'overview') => {
  if (tab === 'explore') prefetchExplore(client, projectId);
  if (tab === 'overview') prefetchOverview(client, projectId);
  return preloadProjectTab(tab);
};
