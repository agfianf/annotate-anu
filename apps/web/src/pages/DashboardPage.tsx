/** Home: workspace pulse, your next job spotlight, filterable work queue, active quality reviews, and recently active projects with one-click jumps. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useDeferredValue, useMemo, useState } from 'react';
import { HomeCharts } from '@/components/home/HomeCharts';
import { JobRow, LeadJobCard, ProjectRow, QualityReviewRow, ReviewRow, RowSkeletons, SectionTitle } from '@/components/home/HomeRows';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { PROJECT_GRID, ProjectCard } from '@/components/projects/ProjectCard';
import { findProjects, sortProjects } from '@/components/projects/projectList';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Database,
  Download,
  Folder,
  Images,
  Play,
  Plus,
  Search,
} from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { useAuth } from '@/contexts/AuthContext';
import { useWarmUp } from '@/hooks/useWarmUp';
import { formatRelativeTime, percent, plural } from '@/lib/format';
import { nextStep, type MyWork, type WorkItem } from '@/lib/my-work';
import { projectOverviewQuery, type ProjectOverview } from '@/lib/previews';
import type { QCSession } from '@/lib/qc-client';
import { myWorkQuery, projectsQuery, reviewsQuery } from '@/lib/queries';
import { progressOf } from '@/lib/review-list';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';

const JOBS = 12;
const REVIEWS = 4;
const QC_REVIEWS = 4;
const PROJECT_ROWS = 6;
const PROJECT_CARDS = 12;

const COULD_NOT_LOAD = 'Could not be loaded';

type JobFilter = 'all' | 'returned' | 'in_progress' | 'assigned';

const countOf = (items: WorkItem[], hasMore: boolean) => `${items.length.toLocaleString()}${hasMore ? '+' : ''}`;

function greetingFor(name?: string | null): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

function ShowMore({ hidden, showsAll, onToggle }: { hidden: number; showsAll: boolean; onToggle: () => void }) {
  if (hidden === 0 && !showsAll) return null;
  return (
    <div className="border-b border-gray-100 bg-white px-2 py-1.5">
      <Button variant="ghost" size="sm" aria-expanded={showsAll} onClick={onToggle}>
        {showsAll ? 'Show fewer' : `Show ${hidden.toLocaleString()} more`}
      </Button>
    </div>
  );
}

function WorkspaceStats({
  projectCount,
  overviews,
  overviewsLoading,
  work,
  workLoading,
  openQcCount,
  qcLoading,
}: {
  projectCount: number | undefined;
  overviews: ReadonlyMap<number, ProjectOverview> | undefined;
  overviewsLoading: boolean;
  work: MyWork | undefined;
  workLoading: boolean;
  /** Missing until the reviews have arrived, and after they could not be read. */
  openQcCount: number | undefined;
  qcLoading: boolean;
}) {
  const totals = useMemo(() => {
    if (!overviews) return null;
    let totalImages = 0;
    let annotatedImages = 0;
    let totalTasks = 0;
    let latestChanged = 0;
    for (const overview of overviews.values()) {
      totalImages += overview.total_images;
      annotatedImages += overview.annotated_images;
      totalTasks += overview.task_count;
      if (overview.changed_at) {
        const ts = Date.parse(overview.changed_at);
        if (ts > latestChanged) latestChanged = ts;
      }
    }
    return {
      totalImages,
      annotatedImages,
      remainingImages: Math.max(0, totalImages - annotatedImages),
      totalTasks,
      pct: percent(annotatedImages, totalImages),
      latestChanged: latestChanged > 0 ? new Date(latestChanged).toISOString() : null,
    };
  }, [overviews]);

  const returnedCount = useMemo(() => (work ? work.next.filter(({ job }) => isReturned(job)).length : 0), [work]);
  const inProgressCount = useMemo(() => (work ? work.next.filter(({ job }) => !isReturned(job) && job.status === 'in_progress').length : 0), [work]);
  /** A card without its answer shows a dash: a zero would read as "nothing to do". */
  const reviewTotal = work && openQcCount !== undefined ? work.to_review.length + openQcCount : undefined;
  const reviewParts = [work && plural(work.to_review.length, 'job'), openQcCount !== undefined && plural(openQcCount, 'QC review')].filter(Boolean);

  const cardClass = 'flex min-w-0 flex-col justify-between bg-white px-4 py-3.5';

  return (
    <section
      aria-label="Workspace overview"
      className="grid grid-cols-2 gap-px border-b border-gray-200 bg-gray-200 lg:grid-cols-4"
    >
      {/* 1. Overall Annotation Progress */}
      <div className={cardClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-gray-600">Annotation progress</span>
          <Images className="size-4 shrink-0 text-brand-600" />
        </div>
        {overviewsLoading && !totals ? (
          <div className="mt-2 space-y-2">
            <div className="skeleton h-6 w-20" />
            <div className="skeleton h-1.5 w-full" />
          </div>
        ) : (
          <div className="mt-1.5">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-gray-900">
                {totals ? `${totals.pct}%` : '–'}
              </span>
              <span className="truncate text-xs tabular-nums text-gray-600">
                {!totals
                  ? COULD_NOT_LOAD
                  : totals.totalImages > 0
                    ? `${totals.annotatedImages.toLocaleString()} / ${totals.totalImages.toLocaleString()}`
                    : 'No images yet'}
              </span>
            </div>
            <ProgressBar
              done={totals?.annotatedImages ?? 0}
              total={totals?.totalImages ?? 0}
              className="mt-2"
            />
          </div>
        )}
      </div>

      {/* 2. Your Open Queue */}
      <div className={cardClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-gray-600">Your open jobs</span>
          {returnedCount > 0 ? (
            <AlertTriangle className="size-4 shrink-0 text-red-600" />
          ) : (
            work && <CheckCircle2 className="size-4 shrink-0 text-success-600" />
          )}
        </div>
        {workLoading && !work ? (
          <div className="mt-2 space-y-2">
            <div className="skeleton h-6 w-16" />
            <div className="skeleton h-3 w-28" />
          </div>
        ) : (
          <div className="mt-1.5">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-gray-900">
                {work ? countOf(work.next, work.has_more_next) : '–'}
              </span>
              {returnedCount > 0 && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-red-800">
                  {returnedCount} returned
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-xs text-gray-600">
              {!work
                ? COULD_NOT_LOAD
                : work.next.length === 0
                  ? 'All caught up'
                  : inProgressCount > 0
                    ? `${plural(inProgressCount, 'job')} in progress`
                    : 'Ready to start'}
            </p>
          </div>
        )}
      </div>

      {/* 3. Pending Reviews & Quality */}
      <Link to="/dashboard/qc" className={cn(cardClass, 'transition-colors hover:bg-brand-50/50')}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-gray-600">Needs review</span>
          <ClipboardCheck className="size-4 shrink-0 text-brand-600" />
        </div>
        {workLoading || qcLoading ? (
          <div className="mt-2 space-y-2">
            <div className="skeleton h-6 w-16" />
            <div className="skeleton h-3 w-28" />
          </div>
        ) : (
          <div className="mt-1.5">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-gray-900">
                {reviewTotal === undefined ? '–' : `${reviewTotal.toLocaleString()}${work?.has_more_to_review ? '+' : ''}`}
              </span>
              <span className="truncate text-xs text-brand-700">Open QC</span>
            </div>
            <p className="mt-1 truncate text-xs text-gray-600">
              {reviewParts.join(' · ') || COULD_NOT_LOAD}
            </p>
          </div>
        )}
      </Link>

      {/* 4. Active Workspace */}
      <Link to="/dashboard/projects" className={cn(cardClass, 'transition-colors hover:bg-brand-50/50')}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-gray-600">Active workspace</span>
          <Boxes className="size-4 shrink-0 text-gray-500" />
        </div>
        {projectCount === undefined ? (
          <div className="mt-2 space-y-2">
            <div className="skeleton h-6 w-20" />
            <div className="skeleton h-3 w-28" />
          </div>
        ) : (
          <div className="mt-1.5">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-gray-900">
                {projectCount.toLocaleString()}
              </span>
              <span className="truncate text-xs text-gray-600">
                {projectCount === 1 ? 'project' : 'projects'}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-gray-600">
              {totals
                ? `${plural(totals.totalTasks, 'task')}${totals.latestChanged ? ` · Active ${formatRelativeTime(totals.latestChanged)}` : ''}`
                : 'View all projects'}
            </p>
          </div>
        )}
      </Link>
    </section>
  );
}

function NextJobs({ work: { next, has_more_next } }: { work: MyWork }) {
  const [showsAll, setShowsAll] = useState(false);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [searchText, setSearchText] = useState('');
  const deferredQuery = useDeferredValue(searchText).trim().toLowerCase();

  const lead = next[0];
  const rest = useMemo(() => next.slice(1), [next]);

  const counts = useMemo(() => {
    let returned = 0;
    let inProgress = 0;
    let assigned = 0;
    for (const { job } of next) {
      if (isReturned(job)) returned++;
      else if (job.status === 'in_progress') inProgress++;
      else assigned++;
    }
    return { returned, inProgress, assigned };
  }, [next]);

  const hasMultipleKinds = [counts.returned > 0, counts.inProgress > 0, counts.assigned > 0].filter(Boolean).length > 1;
  const isFiltering = filter !== 'all' || deferredQuery.length > 0;

  const listSource = isFiltering ? next : rest;
  const filtered = useMemo(() => {
    return listSource.filter(({ job, task, project }) => {
      if (filter === 'returned' && !isReturned(job)) return false;
      if (filter === 'in_progress' && (isReturned(job) || job.status !== 'in_progress')) return false;
      if (filter === 'assigned' && (isReturned(job) || job.status === 'in_progress')) return false;
      if (deferredQuery) {
        const hay = `${project.name} ${task.name} ${job.name ?? ''} #${job.id}`.toLowerCase();
        if (!hay.includes(deferredQuery)) return false;
      }
      return true;
    });
  }, [listSource, filter, deferredQuery]);

  const shown = showsAll ? filtered : filtered.slice(0, JOBS);

  const pillClass = (active: boolean) =>
    cn(
      'h-7 rounded-full border px-2.5 text-xs font-medium transition-colors',
      active
        ? 'border-brand-600 bg-brand-50 text-brand-700'
        : 'border-gray-200 bg-white text-gray-600 hover:border-brand-300 hover:text-gray-900'
    );

  return (
    <section aria-labelledby={rest.length > 0 || hasMultipleKinds ? 'work-heading' : undefined} aria-label={rest.length === 0 && !hasMultipleKinds ? 'Your next job' : undefined}>
      {lead && <LeadJobCard item={lead} />}

      {(rest.length > 0 || hasMultipleKinds) && (
        <>
          <SectionTitle id="work-heading" title="Your next jobs" count={countOf(next, has_more_next)}>
            {next.length > 1 && isReturned(next[0].job) && <span className="text-red-700">Returned work first</span>}
          </SectionTitle>

          {(hasMultipleKinds || next.length > 5) && (
            <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-white px-4 py-2">
              {hasMultipleKinds && (
                <div role="group" aria-label="Filter your jobs" className="flex flex-wrap items-center gap-1.5">
                  <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')} className={pillClass(filter === 'all')}>
                    All {next.length}
                  </button>
                  {counts.returned > 0 && (
                    <button
                      type="button"
                      aria-pressed={filter === 'returned'}
                      onClick={() => setFilter('returned')}
                      className={cn(
                        pillClass(filter === 'returned'),
                        filter !== 'returned' && 'border-red-200 text-red-700 hover:border-red-300'
                      )}
                    >
                      Returned {counts.returned}
                    </button>
                  )}
                  {counts.inProgress > 0 && (
                    <button type="button" aria-pressed={filter === 'in_progress'} onClick={() => setFilter('in_progress')} className={pillClass(filter === 'in_progress')}>
                      In progress {counts.inProgress}
                    </button>
                  )}
                  {counts.assigned > 0 && (
                    <button type="button" aria-pressed={filter === 'assigned'} onClick={() => setFilter('assigned')} className={pillClass(filter === 'assigned')}>
                      Assigned {counts.assigned}
                    </button>
                  )}
                </div>
              )}
              {next.length > 5 && (
                <label className="relative ml-auto min-w-40 flex-1 sm:max-w-56">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-500" />
                  <input
                    type="search"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="Filter jobs"
                    aria-label="Filter your jobs"
                    className="field h-7 !py-0 !pl-8 text-xs"
                  />
                </label>
              )}
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="border-b border-gray-100 bg-white px-4 py-8 text-center text-sm text-gray-600">
              No job matches that filter.{' '}
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setSearchText('');
                }}
                className="font-medium text-brand-700 hover:underline"
              >
                Show all
              </button>
            </div>
          ) : (
            <ul>
              {shown.map((item) => (
                <JobRow key={item.job.id} item={item} isLead={item === lead} />
              ))}
            </ul>
          )}
          <ShowMore hidden={filtered.length - shown.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
        </>
      )}
    </section>
  );
}

function Reviews({ work }: { work: MyWork }) {
  const [showsAll, setShowsAll] = useState(false);
  const { to_review: all } = work;
  const rows = showsAll ? all : all.slice(0, REVIEWS);
  return (
    <section aria-labelledby="review-heading">
      <SectionTitle id="review-heading" title="Waiting for your review" count={countOf(all, work.has_more_to_review)} />
      <ul>
        {rows.map((item) => (
          <ReviewRow key={item.job.id} item={item} />
        ))}
      </ul>
      <ShowMore hidden={all.length - rows.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
    </section>
  );
}

function QualityReviewsSection({
  sessions,
  projectNames,
}: {
  sessions: QCSession[];
  projectNames: ReadonlyMap<number, string>;
}) {
  if (sessions.length === 0) return null;
  return (
    <section aria-labelledby="qc-heading">
      <SectionTitle id="qc-heading" title="Open quality reviews" count={sessions.length}>
        <Link to="/dashboard/qc" className="font-medium text-brand-700 hover:underline">
          All reviews
        </Link>
      </SectionTitle>
      <ul>
        {sessions.slice(0, QC_REVIEWS).map((session) => (
          <QualityReviewRow key={session.id} session={session} projectName={projectNames.get(session.project_id)} />
        ))}
      </ul>
    </section>
  );
}

function QuickJumpSection({ isAdmin }: { isAdmin: boolean }) {
  const linkClass =
    'flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-800 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700';

  return (
    <section aria-labelledby="quick-jump-heading" className="border-t border-gray-200 bg-white p-4">
      <h2 id="quick-jump-heading" className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
        Quick jump
      </h2>
      <div className="grid grid-cols-2 gap-2">
        <Link to="/dashboard/files" className={linkClass}>
          <Folder className="size-3.5 shrink-0 text-gray-500" />
          Browse files
        </Link>
        <Link to="/dashboard/qc" className={linkClass}>
          <ClipboardCheck className="size-3.5 shrink-0 text-gray-500" />
          Quality QC
        </Link>
        <Link to="/dashboard/models" className={linkClass}>
          <Cpu className="size-3.5 shrink-0 text-gray-500" />
          Models
        </Link>
        <Link to="/dashboard/storage" className={linkClass}>
          <Database className="size-3.5 shrink-0 text-gray-500" />
          Storage
        </Link>
        {isAdmin && (
          <Link to="/dashboard/import-cvat" className={cn(linkClass, 'col-span-2')}>
            <Download className="size-3.5 shrink-0 text-gray-500" />
            Import from CVAT
          </Link>
        )}
      </div>
    </section>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const [isCreating, setIsCreating] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const deferredProjectSearch = useDeferredValue(projectSearch);

  const projects = useQuery(projectsQuery());
  const work = useQuery(myWorkQuery(user?.id));
  const overviews = useQuery(projectOverviewQuery());
  const reviews = useQuery(reviewsQuery);

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const isAdmin = user?.role === 'admin';
  const lead = work.data?.next[0]?.job;
  const isWorkLoading = !work.data && !work.isError;
  const hasReviews = !!work.data && work.data.to_review.length > 0;
  /** With nothing to annotate, the projects take the room of the jobs. */
  const isIdle = !!work.data && !lead;

  const projectNames = useMemo(
    () => new Map((projects.data ?? []).map((project) => [project.id, project.name])),
    [projects.data]
  );

  const openQualityReviews = useMemo(
    () => (reviews.data ?? []).filter((session) => !progressOf(session).isFinished),
    [reviews.data]
  );

  // Show the projects with the most recent activity first instead of creation order.
  const sortedProjects = useMemo(
    () => (projects.data ? sortProjects(projects.data, 'changed', overviews.data) : []),
    [projects.data, overviews.data]
  );

  const activeProjects = useMemo(
    () => (deferredProjectSearch.trim() ? findProjects(sortedProjects, deferredProjectSearch) : sortedProjects),
    [sortedProjects, deferredProjectSearch]
  );

  const recent = isIdle ? activeProjects.slice(0, PROJECT_CARDS) : sortedProjects.slice(0, PROJECT_ROWS);
  const topProject = sortedProjects[0];

  useWarmUp([
    ...(work.data?.next.slice(0, 3) ?? []).map(({ job }) => ({ to: '/annotation', search: { jobId: String(job.id) } })),
    ...recent.slice(0, 5).map(({ id }) => ({ to: '/dashboard/projects/$projectId', params: { projectId: String(id) } })),
    ...openQualityReviews.slice(0, 2).map(({ id }) => ({ to: '/dashboard/qc', search: { sessionId: id } })),
  ]);

  const projectsTitle = (
    <SectionTitle id="projects-heading" title="Recently active projects" count={projects.data?.length.toLocaleString()}>
      <Link to="/dashboard/projects" className="text-sm font-medium text-brand-700 hover:underline">
        All projects
      </Link>
    </SectionTitle>
  );

  const projectRows = (
    <ul>
      {recent.map((project) => (
        <ProjectRow key={project.id} project={project} overview={overviews.data?.get(project.id)} />
      ))}
    </ul>
  );

  const hasSidebar = !isIdle || hasReviews || openQualityReviews.length > 0;

  return (
    <>
      <PageHeader title="Home" small={greetingFor(user?.full_name || user?.username)}>
        {topProject && (
          <Link
            to="/dashboard/projects/$projectId"
            params={{ projectId: String(topProject.id) }}
            search={{ tab: 'explore' }}
            title={`Explore ${topProject.name}`}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'max-md:hidden')}
          >
            <Images />
            <span className="max-w-40 truncate">Explore {topProject.name}</span>
          </Link>
        )}
        {canCreate && (
          <Button size="sm" variant={isIdle && recent.length > 0 ? 'default' : 'outline'} onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
        {lead && (
          <Link to="/annotation" search={{ jobId: String(lead.id) }} className={cn(buttonVariants({ size: 'sm' }), 'max-sm:hidden')}>
            <Play />
            {nextStep(lead)} job #{lead.id}
          </Link>
        )}
      </PageHeader>

      {projects.isError && !projects.data ? (
        <ErrorState
          title="Could not load your projects"
          error={projects.error}
          onRetry={() => void projects.refetch()}
          isRetrying={projects.isFetching}
        />
      ) : projects.data?.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title="No projects yet"
          className="py-24"
          action={canCreate && <Button onClick={() => setIsCreating(true)}>Create your first project</Button>}
        >
          {canCreate
            ? 'A project holds the images, the labels and the people who work on them.'
            : 'Ask a project owner to add you to a project. It will show up here.'}
        </EmptyState>
      ) : (
        <div className="page-sheet flex flex-col lg:min-h-[calc(100dvh-69px)]">
          <WorkspaceStats
            projectCount={projects.data?.length}
            overviews={overviews.data}
            overviewsLoading={overviews.isPending}
            work={work.data}
            workLoading={isWorkLoading}
            openQcCount={reviews.data && openQualityReviews.length}
            qcLoading={reviews.isPending}
          />

          <HomeCharts
            projects={sortedProjects}
            overviews={overviews.data}
            overviewsLoading={overviews.isPending}
            work={work.data}
            reviews={reviews.data}
          />

          <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
            <div className="@container min-w-0 flex-1">
              {isIdle ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="size-5 shrink-0 text-success-600" />
                      No open job is assigned to you. Jump into a project below.
                    </span>
                    {(projects.data?.length ?? 0) > 6 && (
                      <label className="relative min-w-44 sm:w-64">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-500" />
                        <input
                          type="search"
                          value={projectSearch}
                          onChange={(event) => setProjectSearch(event.target.value)}
                          placeholder="Find a project"
                          aria-label="Find a project"
                          className="field h-8 !py-0 !pl-8 text-xs"
                        />
                      </label>
                    )}
                  </div>
                  <section aria-labelledby="projects-heading">
                    {projectsTitle}
                    {!projects.data ? (
                      <RowSkeletons count={PROJECT_ROWS} />
                    ) : recent.length === 0 ? (
                      <div className="bg-white px-4 py-12 text-center text-sm text-gray-600">
                        No project matches “{deferredProjectSearch.trim()}”.{' '}
                        <button type="button" onClick={() => setProjectSearch('')} className="font-medium text-brand-700 hover:underline">
                          Clear search
                        </button>
                      </div>
                    ) : (
                      <ul className={cn(PROJECT_GRID, 'p-4')}>
                        {recent.map((project) => (
                          <ProjectCard
                            key={project.id}
                            project={project}
                            overview={overviews.data?.get(project.id) ?? (overviews.isLoading ? undefined : null)}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                </>
              ) : work.data ? (
                <NextJobs work={work.data} />
              ) : (
                <section aria-labelledby="work-heading">
                  <SectionTitle id="work-heading" title="Your next jobs" />
                  {isWorkLoading ? (
                    <RowSkeletons count={6} />
                  ) : (
                    <ErrorState title="Could not load your jobs" error={work.error} onRetry={() => void work.refetch()} isRetrying={work.isFetching} />
                  )}
                </section>
              )}
            </div>

            {hasSidebar && (
              <div
                className={cn(
                  'border-gray-200 bg-white max-lg:border-t lg:w-[390px] lg:shrink-0 lg:border-l',
                  isIdle && 'max-lg:order-first'
                )}
              >
                {work.data && hasReviews && <Reviews work={work.data} />}
                <QualityReviewsSection sessions={openQualityReviews} projectNames={projectNames} />
                {!isIdle && (
                  <section
                    aria-labelledby="projects-heading"
                    className={hasReviews || openQualityReviews.length > 0 ? 'lg:border-t lg:border-gray-200' : undefined}
                  >
                    {projectsTitle}
                    {projects.data ? projectRows : <RowSkeletons count={PROJECT_ROWS} />}
                  </section>
                )}
                <QuickJumpSection isAdmin={isAdmin} />
              </div>
            )}
          </div>
        </div>
      )}

      <NewProjectDialog isOpen={isCreating} onClose={() => setIsCreating(false)} />
    </>
  );
}
