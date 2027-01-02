/** All projects of the user as cards, with search, tags, order, creation and (for administrators) archiving. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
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
import { Choice } from '@/components/ui/Choice';
import { FilterMenu } from '@/components/ui/FilterMenu';
import { Boxes, Download, Plus, Search } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { SearchField } from '@/components/ui/SearchField';
import { Toolbar } from '@/components/ui/Toolbar';
import { useAuth } from '@/contexts/AuthContext';
import { useSearchKey } from '@/hooks/useSearchKey';
import { useWarmUp, WARM_ROWS } from '@/hooks/useWarmUp';
import { usePageTitle } from '@/hooks/usePageTitle';
import { projectsApi, type Project } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { projectOverviewQuery } from '@/lib/previews';
import { projectsQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Somebody who changes what the list shows wants to see its start. */
const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' });

/** The list can be older than what others changed since, so the project is read again first. */
async function saveTags({ id, tags: before = [] }: Project, after: string[]) {
  const { tags: now = [] } = await projectsApi.get(id);
  return projectsApi.update(id, { tags: applyTagChanges(before, after, now) });
}

export default function ProjectsPage() {
  usePageTitle('Projects');
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { order?: string; tags?: unknown };
  const list = useRef<HTMLDivElement>(null);
  const searchInput = useSearchKey();
  const [includeArchived, setIncludeArchived] = useState(false);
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

  return (
    <div>
      <PageHeader title="Projects">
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

      <div className="page-sheet lg:min-h-[calc(100dvh-69px)]">
        {projects?.length !== 0 && (
          <Toolbar className="lg:sticky lg:top-[69px] lg:z-20">
            <SearchField
              ref={searchInput}
              label="Find a project"
              placeholder="Find a project (/)"
              value={searchText}
              onChange={(text) => {
                setSearchText(text);
                toTop();
              }}
              className="w-full sm:w-80"
            />
            {/* On a phone the filter comes first, where its menu has room to open */}
            <div className="max-sm:order-1">
              <Choice
                label="Order of the projects"
                value={order}
                onChange={(value) => {
                  const next = toProjectOrder(value);
                  void navigate({ to: '.', search: (previous) => ({ ...previous, order: next === 'changed' ? undefined : next }), replace: true, resetScroll: false });
                  toTop();
                }}
              >
                {PROJECT_ORDERS.map(({ value, name }) => (
                  <option key={value} value={value} disabled={value === 'progress' && hasNoNumbers}>
                    {name}
                  </option>
                ))}
              </Choice>
            </div>
            <FilterMenu
              count={chosenTags.length + Number(includeArchived)}
              onClear={() => {
                if (chosenTags.length > 0) setTags([]);
                setIncludeArchived(false);
              }}
            >
              {allTags.length > 0 && <TagFilter tags={tagChoices} chosen={chosenTags} onChange={setTags} />}
              <Toggle size="sm" checked={includeArchived} onChange={setIncludeArchived} label="Show archived" />
            </FilterMenu>
            <p role="status" className="type-figure ml-auto text-gray-600 max-sm:order-2">
              {projects && shown && isFiltered && `${shown.length.toLocaleString()} of `}
              {projects?.length.toLocaleString()}
              {projects && <span className="max-sm:sr-only"> {projects.length === 1 ? 'project' : 'projects'}</span>}
            </p>
          </Toolbar>
        )}

        <div ref={list} tabIndex={-1} className="outline-none">
          {isError && !projects ? (
            <ErrorState title="Could not load the projects" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
          ) : !shown ? (
            <div className={cn(PROJECT_GRID, 'p-4 sm:p-6')} role="status" aria-label="Loading projects">
              {Array.from({ length: 12 }, (_, index) => (
                <ProjectCardLoading key={index} />
              ))}
            </div>
          ) : projects?.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title={includeArchived ? 'No projects, archived or active' : 'No projects yet'}
              action={
                <>
                  {canCreate && <Button onClick={() => setIsCreating(true)}>New project</Button>}
                  {!includeArchived && (
                    <Button variant="outline" onClick={() => setIncludeArchived(true)}>
                      Show archived
                    </Button>
                  )}
                </>
              }
            >
              {canCreate
                ? 'A project holds the images, the labels and the people who work on them.'
                : 'Ask a project owner to add you to a project. It will show up here.'}
            </EmptyState>
          ) : shown.length === 0 ? (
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
          ) : (
            <ul className={cn(PROJECT_GRID, 'p-4 sm:p-6')}>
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
            : `“${pending?.project.name}” is hidden from the list. You can restore it at any time: turn on “Show archived” in the filter.`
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
