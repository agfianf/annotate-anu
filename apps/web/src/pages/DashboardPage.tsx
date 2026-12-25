/** Home: the job to go on with, the other work that waits for this person, and the newest projects. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { JobRow, ProjectRow, ReviewRow, RowSkeletons, SectionTitle } from '@/components/home/HomeRows';
import { myWorkQuery } from '@/components/home/queries';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { PROJECT_GRID, ProjectCard } from '@/components/projects/ProjectCard';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Boxes, CheckCircle2, Play, Plus } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { percent, plural } from '@/lib/format';
import { nextStep, type MyWork, type WorkItem } from '@/lib/my-work';
import { projectOverviewQuery } from '@/lib/previews';
import { projectsQuery } from '@/lib/queries';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';

/** Before the others are asked for. */
const JOBS = 12;
const REVIEWS = 4;
const PROJECT_ROWS = 5;
const PROJECT_CARDS = 12;

const countOf = (items: WorkItem[], mayHaveMore: boolean) => `${items.length.toLocaleString()}${mayHaveMore ? '+' : ''}`;

function ShowMore({ hidden, showsAll, onToggle }: { hidden: number; showsAll: boolean; onToggle: () => void }) {
  if (hidden === 0 && !showsAll) return null;
  return (
    <div className="border-b border-gray-100 bg-white px-1 py-1.5">
      <Button variant="ghost" size="sm" aria-expanded={showsAll} onClick={onToggle}>
        {showsAll ? 'Show fewer' : `Show ${hidden.toLocaleString()} more`}
      </Button>
    </div>
  );
}

function NextJobs({ work: { next, mayHaveMore } }: { work: MyWork }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? next : next.slice(0, JOBS);
  return (
    <section aria-labelledby="work-heading">
      <SectionTitle id="work-heading" title="Your next jobs" count={countOf(next, mayHaveMore.next)}>
        {next.length > 1 && isReturned(next[0].job) && 'Returned work first'}
      </SectionTitle>
      <ul>
        {shown.map((item) => (
          <JobRow key={item.job.id} item={item} isLead={item === next[0]} />
        ))}
      </ul>
      <ShowMore hidden={next.length - shown.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
    </section>
  );
}

function Reviews({ work }: { work: MyWork }) {
  const [showsAll, setShowsAll] = useState(false);
  const rows = showsAll ? work.toReview : work.toReview.slice(0, REVIEWS);
  return (
    <section aria-labelledby="review-heading">
      <SectionTitle id="review-heading" title="Waiting for your review" count={countOf(work.toReview, work.mayHaveMore.toReview)} />
      <ul>
        {rows.map((item) => (
          <ReviewRow key={item.job.id} item={item} />
        ))}
      </ul>
      <ShowMore hidden={work.toReview.length - rows.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
    </section>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [isCreating, setIsCreating] = useState(false);
  const projects = useQuery(projectsQuery());
  const work = useQuery(myWorkQuery(queryClient, user?.id, projects.data));
  const overviews = useQuery(projectOverviewQuery());

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const lead = work.data?.next[0]?.job;
  const isWorkLoading = !work.data && !work.isError;
  const hasReviews = !!work.data && work.data.toReview.length > 0;
  /** With nothing to annotate, the projects take the room of the jobs. */
  const isIdle = !!work.data && !lead;

  const newest = projects.data?.slice(0, PROJECT_CARDS) ?? [];
  const recent = isIdle ? newest : newest.slice(0, PROJECT_ROWS);

  const scanned = work.data?.scannedProjects;
  const scope = scanned && projects.data && scanned < projects.data.length ? ` in your ${scanned} newest projects` : '';

  const projectsTitle = (
    <>
      <SectionTitle id="projects-heading" title="Projects" count={projects.data?.length.toLocaleString()}>
        <Link to="/dashboard/projects" className="text-sm font-medium text-brand-700 hover:underline">
          All projects
        </Link>
      </SectionTitle>
      {work.data && (
        <p className="border-b border-gray-100 bg-white px-4 py-2.5 text-xs leading-4 tabular-nums text-gray-600">
          {plural(work.data.openTasks, 'open task')},{' '}
          {work.data.totalImages > 0
            ? `${work.data.annotatedImages.toLocaleString()} of ${plural(work.data.totalImages, 'image')} annotated (${percent(work.data.annotatedImages, work.data.totalImages)}%)`
            : 'no images yet'}
          {scope}
        </p>
      )}
    </>
  );
  const projectRows = (
    <ul>
      {recent.map((project) => (
        <ProjectRow key={project.id} project={project} overview={overviews.data?.get(project.id)} />
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader title="Home" small={`Welcome back, ${user?.full_name || user?.username}`}>
        {canCreate && (
          <Button variant={isIdle && recent.length > 0 ? 'default' : 'outline'} onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
        {lead && (
          <Link to="/annotation" search={{ jobId: String(lead.id) }} className={cn(buttonVariants(), 'max-sm:hidden')}>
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
        <div className="flex flex-col lg:min-h-[calc(100dvh-69px)] lg:flex-row">
          <div className="@container min-w-0 flex-1">
            {isIdle ? (
              <>
                <p className="flex items-center gap-2 border-b border-gray-200 bg-white px-4 py-4 text-sm text-gray-600">
                  <CheckCircle2 className="size-5 shrink-0 text-success-600" />
                  No open job is assigned to you{scope || (work.data?.mayHaveMore.next ? ' in the tasks that were looked through' : '')}. Pick one in a project below.
                </p>
                <section aria-labelledby="projects-heading">
                  {projectsTitle}
                  <ul className={cn(PROJECT_GRID, 'p-2')}>
                    {recent.map((project) => (
                      <ProjectCard key={project.id} project={project} overview={overviews.data?.get(project.id) ?? (overviews.isLoading ? undefined : null)} />
                    ))}
                  </ul>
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

          {(!isIdle || hasReviews) && (
            <div
              className={cn(
                'border-gray-200 bg-white max-lg:border-t lg:w-[380px] lg:shrink-0 lg:border-l',
                isIdle && 'max-lg:order-first'
              )}
            >
              {work.data && hasReviews && <Reviews work={work.data} />}
              {!isIdle && (
                <section aria-labelledby="projects-heading" className={hasReviews ? 'lg:mt-4 lg:border-t lg:border-gray-200' : undefined}>
                  {projectsTitle}
                  {projects.data ? projectRows : <RowSkeletons count={PROJECT_ROWS} />}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      <NewProjectDialog isOpen={isCreating} onClose={() => setIsCreating(false)} />
    </>
  );
}
