/** The tabs of the project page. Only one is mounted at a time, so each is its own chunk. */

import type { QueryClient } from '@tanstack/react-query';
import { lazyRouteComponent } from '@tanstack/react-router';
import type { ProjectTabId } from '@/components/ProjectTabs';
import { prefetchExplore } from '@/lib/explore-queries';

export const ProjectReadmeTab = lazyRouteComponent(() => import('@/components/ProjectReadmeTab'));
export const ProjectTasksTab = lazyRouteComponent(() => import('@/components/ProjectTasksTab'));
export const ProjectConfigurationTab = lazyRouteComponent(() => import('@/components/ProjectConfigurationTab'));
export const ProjectVersionsTab = lazyRouteComponent(() => import('@/components/ProjectVersionsTab'));
export const ProjectExploreTab = lazyRouteComponent(() => import('@/components/ProjectExploreTab'));
export const ProjectAutoLabelTab = lazyRouteComponent(() => import('@/components/ProjectAutoLabelTab'));

const TABS = {
  readme: ProjectReadmeTab,
  tasks: ProjectTasksTab,
  configuration: ProjectConfigurationTab,
  versions: ProjectVersionsTab,
  explore: ProjectExploreTab,
  'auto-label': ProjectAutoLabelTab,
};

/**
 * Load a tab before it is shown; without one, the two the page may open on. The route waits for this next to its own chunk: a tab that suspends after the page frame appeared is held back by React for 300 ms, since it spaces out the reveals of nested placeholders.
 */
const preloadProjectTab = async (tab?: ProjectTabId) => {
  await Promise.all((tab ? [tab] : (['tasks', 'readme'] as const)).map((id) => TABS[id].preload?.()));
};

/** The same with what the tab reads. Explore asks for the most; the others start with the project and its tasks, which the page has. */
export const prefetchProjectTab = (client: QueryClient, projectId: string, tab?: ProjectTabId, isPlain = true) => {
  if (tab === 'explore' && isPlain) prefetchExplore(client, projectId);
  return preloadProjectTab(tab);
};
