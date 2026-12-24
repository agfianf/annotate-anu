/** Home: the job to go on with, the other work that waits for this person, and the newest projects. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { JobRow, ProjectRow, ReviewRow, RowSkeletons, SectionTitle } from '@/components/home/HomeRows';
import { JobTile, ProjectTile } from '@/components/home/HomeTile';
import { myWorkQuery, usePictures } from '@/components/home/queries';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Boxes, CheckCircle2, Play, Plus } from '@/components/ui/icons';
import { ListGroup } from '@/components/ui/ListGroup';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { percent, plural } from '@/lib/format';
import { nextStep, type MyWork, type WorkItem } from '@/lib/my-work';
import { projectOverviewQuery } from '@/lib/previews';
import { projectsQuery } from '@/lib/queries';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';

const TILES = 4;
/** Tiles and rows together, before the others are asked for. */
const JOBS = 12;
const REVIEWS = 4;
const PROJECT_ROWS = 5;
const PROJECT_TILES = 6;

const WIDE = '@lg:col-span-2 @3xl:col-span-12';
const LONG = '@3xl:col-span-7';
const SHORT = '@3xl:col-span-5';
/** How wide each tile is, by how many there are. The rows are always full. */
const SPANS = [[], [WIDE], [LONG, SHORT], [WIDE, SHORT, LONG], [LONG, SHORT, SHORT, LONG]];

const jobId = ({ job }: WorkItem) => Number(job.id);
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
  const pictures = usePictures('jobs', shown.map(jobId), JOBS);
  // Large tiles are for pictures: without any, all jobs are rows.
  const tiles = pictures.isBare ? [] : shown.slice(0, TILES);
  const rows = (
    <>
      <ul>
        {shown.slice(tiles.length).map((item) => (
          <JobRow key={item.job.id} item={item} pictures={pictures} isLead={item === next[0]} />
        ))}
      </ul>
      <ShowMore hidden={next.length - shown.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
    </>
  );

  return (
    <section aria-labelledby="work-heading">
      <SectionTitle id="work-heading" title="Your next jobs" count={countOf(next, mayHaveMore.next)}>
        {next.length > 1 && isReturned(next[0].job) && 'Returned work first'}
      </SectionTitle>
      {tiles.length > 0 && (
        <ul className="grid grid-cols-1 gap-2 p-2.5 @lg:grid-cols-2 @3xl:grid-cols-12 @3xl:px-3">
          {tiles.map((item, index) => (
            <li
              key={item.job.id}
              className={cn(
                index === 0 ? 'h-64' : 'h-48',
                tiles.length < 3 ? '@lg:h-[clamp(220px,calc(100dvh-176px),560px)]' : '@lg:h-[clamp(220px,calc((100dvh-176px)/2),440px)]',
                SPANS[tiles.length][index]
              )}
            >
              <JobTile item={item} picture={pictures.of(item.job.id)} isLead={index === 0} isWide={tiles.length === 1} />
            </li>
          ))}
        </ul>
      )}
      {tiles.length === 0 && rows}
      {tiles.length > 0 && tiles.length < next.length && (
        <ListGroup title="More jobs" count={next.length - tiles.length}>
          {rows}
        </ListGroup>
      )}
    </section>
  );
}

function Reviews({ work }: { work: MyWork }) {
  const [showsAll, setShowsAll] = useState(false);
  const rows = showsAll ? work.toReview : work.toReview.slice(0, REVIEWS);
  const pictures = usePictures('jobs', rows.map(jobId), REVIEWS);
  return (
    <section aria-labelledby="review-heading">
      <SectionTitle id="review-heading" title="Waiting for your review" count={countOf(work.toReview, work.mayHaveMore.toReview)} />
      <ul>
        {rows.map((item) => (
          <ReviewRow key={item.job.id} item={item} pictures={pictures} />
        ))}
      </ul>
      <ShowMore hidden={work.toReview.length - rows.length} showsAll={showsAll} onToggle={() => setShowsAll(!showsAll)} />
    </section>
  );
}

function TileSkeletons() {
  return (
    <div role="status" aria-label="Loading your jobs" className="grid gap-2 p-2.5 @3xl:grid-cols-12 @3xl:px-3">
      {[LONG, SHORT].map((span) => (
        <div key={span} className={cn('skeleton h-64 rounded @lg:h-[clamp(220px,calc((100dvh-176px)/2),440px)]', span)} />
      ))}
    </div>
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

  const newest = projects.data?.slice(0, PROJECT_TILES) ?? [];
  const recent = isIdle ? newest : newest.slice(0, PROJECT_ROWS);
  const covers = usePictures('projects', newest.map((project) => project.id), PROJECT_TILES);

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
        <ProjectRow key={project.id} project={project} overview={overviews.data?.get(project.id)} pictures={covers} />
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
                  {covers.isBare ? (
                    projectRows
                  ) : (
                    <ul className="grid grid-cols-1 gap-2 p-2.5 @lg:grid-cols-2 @3xl:grid-cols-3 @3xl:px-3">
                      {recent.map((project) => (
                        <li key={project.id} className="h-52 @3xl:h-64">
                          <ProjectTile project={project} overview={overviews.data?.get(project.id)} picture={covers.of(project.id)} />
                        </li>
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
                  <TileSkeletons />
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
