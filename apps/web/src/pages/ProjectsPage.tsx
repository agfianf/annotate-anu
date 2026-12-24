/** All projects of the user as cards with their own pictures, with search, order, creation and (for administrators) archiving. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useDeferredValue, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { ProjectCard, ProjectCardLoading, type ProjectAction } from '@/components/projects/ProjectCard';
import { findProjects, PROJECT_ORDERS, sortProjects, toProjectOrder } from '@/components/projects/projectList';
import { useCovers } from '@/components/projects/useCovers';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { Boxes, ChevronDown, Plus, Search } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { Toolbar } from '@/components/ui/Toolbar';
import { useAuth } from '@/contexts/AuthContext';
import { projectsApi, type Project } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { plural } from '@/lib/format';
import { projectOverviewQuery } from '@/lib/previews';
import { projectsQuery } from '@/lib/queries';

/** Three cards a row at 1440 px, one on a phone. */
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-1.5';

/** Somebody who changes what the list shows wants to see its start. */
const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' });

export default function ProjectsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { order?: string };
  const list = useRef<HTMLDivElement>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [pending, setPending] = useState<{ action: 'archive' | 'delete'; project: Project } | null>(null);
  const { data: projects, error, isError, isFetching, refetch } = useQuery({
    ...projectsQuery(includeArchived),
    placeholderData: keepPreviousData,
  });
  const numbers = useQuery({ ...projectOverviewQuery(includeArchived), placeholderData: keepPreviousData });
  const { watch, near, pictures } = useCovers();

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const isAdmin = user?.role === 'admin';
  // Without the numbers there is no telling which project is further.
  const hasNoNumbers = !numbers.data && numbers.errorUpdateCount > 0;
  const chosenOrder = toProjectOrder(search.order);
  const order = hasNoNumbers && chosenOrder === 'progress' ? 'changed' : chosenOrder;
  const query = useDeferredValue(searchText).trim();
  // They also tell what was worked on last. The list waits for them, instead of changing its order under the pointer.
  const isInOrder = order === 'name' || numbers.data !== undefined || hasNoNumbers;
  const shown = projects && isInOrder ? sortProjects(findProjects(projects, query), order, numbers.data) : undefined;

  const overviewOf = (id: number) => numbers.data?.get(id) ?? (numbers.isFetching && !hasNoNumbers ? undefined : null);

  const run = useCallback(
    async (request: Promise<unknown>, done: string, failed: string) => {
      try {
        await request;
        toast.success(done);
      } catch (err) {
        toast.error(getApiErrorMessage(err, failed));
      }
      void queryClient.invalidateQueries({ queryKey: projectOverviewQuery().queryKey.slice(0, 2) });
      await queryClient.invalidateQueries({ queryKey: ['projects'], predicate: ({ queryKey }) => queryKey[1] !== 'overview' });
    },
    [queryClient]
  );

  const handleAction = useCallback(
    (action: ProjectAction, project: Project) => {
      if (action === 'restore') void run(projectsApi.unarchive(project.id), 'Project restored', 'The project could not be restored');
      else setPending({ action, project });
    },
    [run]
  );

  const count = projects && (query ? `${shown?.length.toLocaleString()} of ${plural(projects.length, 'project')}` : plural(projects.length, 'project'));

  return (
    <div>
      <PageHeader title="Projects" small={count ?? '\u00a0'}>
        {canCreate && (
          <Button onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
      </PageHeader>

      <div className="px-2 pb-2">
        <div className="bg-canvas pb-1.5 pt-2 lg:sticky lg:top-[69px] lg:z-20">
          <Toolbar>
            {projects?.length !== 0 && (
              <>
                <div className="relative w-full sm:w-[330px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  <input
                    type="search"
                    className="field h-9 pl-9 text-sm"
                    placeholder="Find a project"
                    aria-label="Find a project"
                    value={searchText}
                    onChange={(event) => {
                      setSearchText(event.target.value);
                      toTop();
                    }}
                  />
                </div>
                <div className="relative">
                  <select
                    aria-label="Order of the projects"
                    className="field h-9 w-auto cursor-pointer appearance-none py-0 pr-8 text-sm font-medium"
                    value={order}
                    onChange={(event) => {
                      const next = toProjectOrder(event.target.value);
                      void navigate({ to: '.', search: (previous) => ({ ...previous, order: next === 'changed' ? undefined : next }), replace: true, resetScroll: false });
                      toTop();
                    }}
                  >
                    {PROJECT_ORDERS.map(({ value, name }) => (
                      <option key={value} value={value} disabled={value === 'progress' && hasNoNumbers}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </div>
              </>
            )}
            <div className="ml-auto px-2 py-1.5">
              <Toggle size="sm" checked={includeArchived} onChange={setIncludeArchived} label="Show archived" />
            </div>
          </Toolbar>
        </div>
        <p role="status" className="sr-only">
          {query && count}
        </p>

        <div ref={list} tabIndex={-1} className="outline-none">
          {isError && !projects ? (
            <div className="surface">
              <ErrorState title="Could not load the projects" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
            </div>
          ) : !shown ? (
            <div className={GRID} role="status" aria-label="Loading projects">
              {Array.from({ length: 6 }, (_, index) => (
                <ProjectCardLoading key={index} />
              ))}
            </div>
          ) : projects?.length === 0 ? (
            <div className="surface">
              <EmptyState
                icon={Boxes}
                title={includeArchived ? 'No projects, archived or active' : 'No projects yet'}
                action={canCreate && <Button onClick={() => setIsCreating(true)}>Create a project</Button>}
              >
                {canCreate
                  ? 'A project holds the images, the labels and the people who work on them.'
                  : 'Ask a project owner to add you to a project. It will show up here.'}
              </EmptyState>
            </div>
          ) : shown.length === 0 ? (
            <div className="surface">
              <EmptyState
                icon={Search}
                title={`No project matches “${query}”`}
                action={
                  <Button variant="outline" onClick={() => setSearchText('')}>
                    Clear the search
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className={GRID}>
              {shown.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  overview={overviewOf(project.id)}
                  pictures={pictures.get(project.id)}
                  isNear={near.has(project.id)}
                  canManage={isAdmin}
                  onAction={handleAction}
                  watch={watch}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      <NewProjectDialog isOpen={isCreating} onClose={() => setIsCreating(false)} />
      <ConfirmationModal
        isOpen={pending !== null}
        onClose={() => setPending(null)}
        title={pending?.action === 'delete' ? 'Delete this project?' : 'Archive this project?'}
        message={
          pending?.action === 'delete'
            ? `“${pending.project.name}” and all its tasks, jobs and annotations are deleted for good. This cannot be undone.`
            : `“${pending?.project.name}” is hidden from the list. You can restore it at any time with “Show archived”.`
        }
        confirmText={pending?.action === 'delete' ? 'Delete project' : 'Archive project'}
        isDangerous={pending?.action === 'delete'}
        onConfirm={async () => {
          if (!pending) return;
          const { action, project } = pending;
          await (action === 'delete'
            ? run(projectsApi.delete(project.id), 'Project deleted', 'The project could not be deleted')
            : run(projectsApi.archive(project.id), 'Project archived', 'The project could not be archived'));
          // The focus would go back to a card that is gone.
          const isGone = !queryClient.getQueryData(projectsQuery(includeArchived).queryKey)?.some(({ id }) => id === project.id);
          if (isGone) list.current?.focus({ preventScroll: true });
        }}
      />
    </div>
  );
}
