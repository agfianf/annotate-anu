/** All projects of the user as cards, with search, tags, order, creation and (for administrators) archiving. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import { EditTagsDialog } from '@/components/projects/EditTagsDialog';
import { PROJECT_GRID, ProjectCard, ProjectCardLoading, type ProjectAction } from '@/components/projects/ProjectCard';
import { applyTagChanges, findProjects, isSameTag, PROJECT_ORDERS, readTags, sortProjects, tagsOf, toProjectOrder, withTags } from '@/components/projects/projectList';
import { TagFilter } from '@/components/projects/TagFilter';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Boxes, ChevronDown, Download, Plus, Search } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { Toolbar } from '@/components/ui/Toolbar';
import { useAuth } from '@/contexts/AuthContext';
import { useWarmUp, WARM_ROWS } from '@/hooks/useWarmUp';
import { projectsApi, type Project } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { plural } from '@/lib/format';
import { projectOverviewQuery } from '@/lib/previews';
import { projectsQuery } from '@/lib/queries';

/** Somebody who changes what the list shows wants to see its start. */
const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' });

/** The list can be older than what others changed since, so the project is read again first. */
async function saveTags({ id, tags: before = [] }: Project, after: string[]) {
  const { tags: now = [] } = await projectsApi.get(id);
  return projectsApi.update(id, { tags: applyTagChanges(before, after, now) });
}

export default function ProjectsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { order?: string; tags?: unknown };
  const list = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [includeArchived, setIncludeArchived] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (searchInput.current) {
        event.preventDefault();
        searchInput.current.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [isCreating, setIsCreating] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [pending, setPending] = useState<{ action: 'archive' | 'delete'; project: Project } | null>(null);
  const [tagging, setTagging] = useState<Project | null>(null);
  const { data: projects, error, isError, isFetching, refetch } = useQuery({
    ...projectsQuery(includeArchived),
    placeholderData: keepPreviousData,
  });
  const numbers = useQuery({ ...projectOverviewQuery(includeArchived), placeholderData: keepPreviousData });

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const isAdmin = user?.role === 'admin';
  // Without the numbers there is no telling which project is further.
  const hasNoNumbers = !numbers.data && numbers.errorUpdateCount > 0;
  const chosenOrder = toProjectOrder(search.order);
  const order = hasNoNumbers && chosenOrder === 'progress' ? 'changed' : chosenOrder;
  const query = useDeferredValue(searchText).trim();
  // They also tell what was worked on last. The list waits for them, instead of changing its order under the pointer.
  const isInOrder = order === 'name' || numbers.data !== undefined || hasNoNumbers;
  const allTags = useMemo(() => tagsOf(projects ?? []), [projects]);
  // One that no project has any more would leave nothing, with no way to turn it off
  const chosenTags = readTags(search.tags).filter((tag) => allTags.some((known) => isSameTag(known.tag, tag)));
  const found = projects && withTags(findProjects(projects, query), chosenTags);
  const shown = found && isInOrder ? sortProjects(found, order, numbers.data) : undefined;
  const isFiltered = !!query || chosenTags.length > 0;
  useWarmUp((shown ?? []).slice(0, WARM_ROWS).map(({ id }) => ({ to: '/dashboard/projects/$projectId', params: { projectId: String(id) } })));
  const tagChoices = allTags.map(({ tag }) => ({ tag, count: found?.filter((project) => project.tags?.some((own) => isSameTag(own, tag))).length ?? 0 }));

  const overviewOf = (id: number) => numbers.data?.get(id) ?? (numbers.isFetching && !hasNoNumbers ? undefined : null);

  const run = useCallback(
    async (request: Promise<unknown>, done: string, failed: string) => {
      let isDone = true;
      try {
        await request;
        toast.success(done);
      } catch (err) {
        isDone = false;
        toast.error(getApiErrorMessage(err, failed));
      }
      void queryClient.invalidateQueries({ queryKey: projectOverviewQuery().queryKey.slice(0, 2) });
      await queryClient.invalidateQueries({ queryKey: ['projects'], predicate: ({ queryKey }) => queryKey[1] !== 'overview' });
      return isDone;
    },
    [queryClient]
  );

  const handleAction = useCallback(
    (action: ProjectAction, project: Project) => {
      if (action === 'restore') void run(projectsApi.unarchive(project.id), 'Project restored', 'The project could not be restored');
      else if (action === 'tags') setTagging(project);
      else setPending({ action, project });
    },
    [run]
  );

  const setTags = useCallback(
    (tags: string[]) => {
      void navigate({ to: '.', search: ((previous: object) => ({ ...previous, tags: tags.length > 0 ? tags : undefined })) as never, replace: true, resetScroll: false });
      toTop();
    },
    [navigate]
  );
  const showTag = useCallback((tag: string) => setTags([tag]), [setTags]);

  const count = projects && (isFiltered ? `${shown?.length.toLocaleString()} of ${plural(projects.length, 'project')}` : plural(projects.length, 'project'));

  return (
    <div>
      <PageHeader title="Projects" small={count ?? '\u00a0'}>
        {isAdmin && (
          <Link to="/dashboard/import-cvat" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Download />
            Import from CVAT
          </Link>
        )}
        {canCreate && projects?.length !== 0 && (
          <Button size="sm" onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
      </PageHeader>

      <div className="page-frame px-4 pb-4">
        <div className="bg-canvas pb-2 pt-4 lg:sticky lg:top-[69px] lg:z-20">
          <Toolbar>
            {projects?.length !== 0 && (
              <>
                <div className="relative w-full sm:w-[330px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  <input
                    ref={searchInput}
                    type="search"
                    className="field h-9 pl-9 text-sm"
                    placeholder="Find a project (/)"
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
            {allTags.length > 0 && <TagFilter tags={tagChoices} chosen={chosenTags} onChange={setTags} />}
          </Toolbar>
        </div>
        <p role="status" className="sr-only">
          {isFiltered && count}
        </p>

        <div ref={list} tabIndex={-1} className="mt-2 outline-none">
          {isError && !projects ? (
            <div className="surface">
              <ErrorState title="Could not load the projects" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
            </div>
          ) : !shown ? (
            <div className={PROJECT_GRID} role="status" aria-label="Loading projects">
              {Array.from({ length: 12 }, (_, index) => (
                <ProjectCardLoading key={index} />
              ))}
            </div>
          ) : projects?.length === 0 ? (
            <div className="surface">
              <EmptyState
                icon={Boxes}
                title={includeArchived ? 'No projects, archived or active' : 'No projects yet'}
                action={canCreate && <Button onClick={() => setIsCreating(true)}>New project</Button>}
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
                title={query && chosenTags.length === 0 ? `No project matches “${query}”` : 'No project matches these filters'}
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearchText('');
                      if (chosenTags.length > 0) setTags([]);
                    }}
                  >
                    {chosenTags.length > 0 ? 'Clear the filters' : 'Clear the search'}
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className={PROJECT_GRID}>
              {shown.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  overview={overviewOf(project.id)}
                  onAction={handleAction}
                  canArchive={isAdmin}
                  onTag={showTag}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      <EditTagsDialog
        project={tagging}
        projects={projects ?? []}
        onClose={() => setTagging(null)}
        onSave={(project, tags) => run(saveTags(project, tags), 'Tags saved', 'The tags could not be saved')}
      />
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
