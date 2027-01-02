/** Home: the next job, how long the others have waited, how far the projects are and how good the annotations. Every panel leads to where one acts on it. */

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ActivityPanel } from '@/components/home/ActivityPanel';
import { mostDisputed, PROJECT_ROWS } from '@/components/home/home';
import { JobsPanel, JobsSkeleton, type JobsTab } from '@/components/home/JobsPanel';
import { NextPanel } from '@/components/home/NextPanel';
import { ProgressPanel } from '@/components/home/ProgressPanel';
import { QualityPanel } from '@/components/home/QualityPanel';
import { WaitingPanel } from '@/components/home/WaitingPanel';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { sortProjects } from '@/components/projects/projectList';
import { Button } from '@/components/ui/button';
import { Boxes, Plus } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { useWarmUp } from '@/hooks/useWarmUp';
import { usePageTitle } from '@/hooks/usePageTitle';
import { activityQuery, isWithoutActivity } from '@/lib/activity';
import { longestFirst, waitingJobs, type MyWork } from '@/lib/my-work';
import { projectOverviewQuery } from '@/lib/previews';
import { myWorkQuery, projectsQuery, reviewsQuery } from '@/lib/queries';

/** What to do now, and the lists without it. */
function planOf(work: MyWork) {
  const reviews = longestFirst(work.to_review);
  const lead = work.next[0];
  const next = lead ? { step: 'work' as const, item: lead } : reviews[0] ? { step: 'review' as const, item: reviews[0] } : { step: 'none' as const };
  const tabs: JobsTab[] = [
    { id: 'todo' as const, title: 'To do', items: longestFirst(work.next.slice(1)), count: work.next.length, hasMore: work.has_more_next },
    { id: 'review' as const, title: 'To review', items: lead ? reviews : reviews.slice(1), count: reviews.length, hasMore: work.has_more_to_review },
  ];
  return { next, tabs: tabs.filter(({ count }) => count > 0), hasList: tabs.some(({ items }) => items.length > 0) };
}

export default function DashboardPage() {
  usePageTitle('Home');
  const { user } = useAuth();
  const [isCreating, setIsCreating] = useState(false);

  const projects = useQuery(projectsQuery());
  const work = useQuery(myWorkQuery(user?.id));
  const overviews = useQuery(projectOverviewQuery());
  const reviews = useQuery(reviewsQuery);
  const activity = useQuery(activityQuery(user?.id));

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const plan = useMemo(() => work.data && planOf(work.data), [work.data]);
  // Today is the day the jobs were read
  const now = useMemo(() => new Date(work.dataUpdatedAt), [work.dataUpdatedAt]);
  const waiting = useMemo(() => work.data && waitingJobs(work.data, now), [work.data, now]);

  // Nothing to show about the user: the projects move up next to the sentence that says so
  const hasJobs = plan ? plan.next.step !== 'none' : !work.isError;
  const hasList = hasJobs && plan?.hasList !== false;
  // An older server does not count them, and then quality has the row for itself
  const hasActivity = !!activity.data || !isWithoutActivity(activity.error);

  // Until the numbers are there or failed, the order of the projects is not known
  const sorted = useMemo(
    () => (projects.data && !overviews.isPending ? sortProjects(projects.data, 'changed', overviews.data) : undefined),
    [projects.data, overviews.isPending, overviews.data]
  );
  // One without images has no progress, so it comes after the others
  const hasImages = ({ id }: { id: number }) => (overviews.data?.get(id)?.total_images ?? 0) > 0;
  const recent = sorted && [...sorted.filter(hasImages), ...sorted.filter((project) => !hasImages(project))].slice(0, PROJECT_ROWS);
  const latest = sorted?.[0];

  const shownJobs = plan ? [...(plan.next.step === 'work' ? [plan.next.item] : []), ...(plan.tabs.find(({ id }) => id === 'todo')?.items.slice(0, 2) ?? [])] : [];
  const disputed = reviews.data && mostDisputed(reviews.data);
  useWarmUp([
    ...shownJobs.map(({ job }) => ({ to: '/annotation', search: { jobId: String(job.id) } })),
    ...(recent?.slice(0, 5) ?? []).map(({ id }) => ({ to: '/dashboard/projects/$projectId', params: { projectId: String(id) } })),
    ...(disputed ? [{ to: '/dashboard/qc', search: { sessionId: disputed.id } }] : []),
  ]);

  return (
    <>
      <PageHeader title="Home">
        {canCreate && projects.data?.length !== 0 && (
          <Button size="sm" variant="outline" onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
      </PageHeader>

      {projects.isError && !projects.data ? (
        <ErrorState title="Could not load your projects" error={projects.error} onRetry={() => void projects.refetch()} isRetrying={projects.isFetching} />
      ) : projects.data?.length === 0 ? (
        <EmptyState icon={Boxes} title="No projects yet" className="py-24" action={canCreate && <Button onClick={() => setIsCreating(true)}>Create your first project</Button>}>
          {canCreate ? 'A project holds the images, the labels and the people who work on them.' : 'Ask a project owner to add you to a project. It will show up here.'}
        </EmptyState>
      ) : (
        // The ground shows between the panels as the lines they share. On a phone the lists come before the charts.
        <div className="page-sheet grid grid-cols-[minmax(0,1fr)] gap-px border-b border-rule bg-rule lg:grid-cols-[359px_minmax(0,1fr)] xl:grid-cols-[431px_minmax(0,1fr)]">
          <NextPanel
            next={plan?.next}
            failed={work.isError && !work.data ? work : undefined}
            project={latest && { id: latest.id, name: latest.name, changedAt: overviews.data?.get(latest.id)?.changed_at ?? latest.updated_at, canManage: !!overviews.data?.get(latest.id)?.can_manage }}
          />
          {hasJobs && <WaitingPanel jobs={waiting} hasMore={!!work.data && (work.data.has_more_next || work.data.has_more_to_review)} className="max-lg:order-3" />}
          <ProgressPanel
            projects={recent}
            count={projects.data?.length ?? 0}
            overviews={overviews.data}
            failed={overviews.isError && !overviews.data ? overviews : undefined}
            isWide={hasJobs && !hasList}
            className={`max-lg:order-4 ${hasJobs && !hasList ? 'lg:col-span-2' : ''}`}
          />
          {hasList && (plan ? <JobsPanel tabs={plan.tabs} now={now} className="max-lg:order-2" /> : <JobsSkeleton className="max-lg:order-2" />)}
          <QualityPanel reviews={reviews.data} failed={reviews.isError && !reviews.data ? reviews : undefined} isWide={!hasActivity} className={`max-lg:order-5 ${hasActivity ? '' : 'lg:col-span-2'}`} />
          {hasActivity && <ActivityPanel days={activity.data} failed={activity.isError && !activity.data ? activity : undefined} className="max-lg:order-6" />}
        </div>
      )}

      <NewProjectDialog isOpen={isCreating} onClose={() => setIsCreating(false)} />
    </>
  );
}
