/** All projects of the user, with search, creation and (for administrators) archiving. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useDeferredValue, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { NewProjectDialog } from '@/components/NewProjectDialog';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Boxes, Plus, Search, Trash2 } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { projectsApi, type Project } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { projectsQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** Below this many projects a search field is only in the way. */
const SEARCH_FROM = 7;

export default function ProjectsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [pending, setPending] = useState<{ action: 'archive' | 'delete'; project: Project } | null>(null);
  const { data: projects, error, isError, isFetching, refetch } = useQuery({
    ...projectsQuery(includeArchived),
    placeholderData: keepPreviousData,
  });

  const canCreate = user?.role === 'admin' || user?.role === 'member';
  const isAdmin = user?.role === 'admin';
  const query = useDeferredValue(searchText).trim().toLowerCase();
  const shown = projects?.filter((project) => !query || `#${project.id} ${project.name} ${project.description ?? ''}`.toLowerCase().includes(query));

  const run = async (request: Promise<unknown>, done: string, failed: string) => {
    try {
      await request;
      toast.success(done);
    } catch (err) {
      toast.error(getApiErrorMessage(err, failed));
    }
    await queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  return (
    <div>
      <PageHeader title="Projects">
        <Toggle checked={includeArchived} onChange={setIncludeArchived} label="Show archived" />
        {canCreate && (
          <Button onClick={() => setIsCreating(true)}>
            <Plus />
            New project
          </Button>
        )}
      </PageHeader>

      {projects && projects.length >= SEARCH_FROM && (
        <div className="relative mb-5 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          <input
            type="search"
            className="field pl-9"
            placeholder="Find a project"
            aria-label="Find a project"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
      )}

      {isError && !projects ? (
        <div className="surface">
          <ErrorState title="Could not load the projects" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        </div>
      ) : !shown ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading projects">
          {Array.from({ length: 9 }, (_, index) => (
            <div key={index} className="surface flex h-[8.5rem] flex-col p-5">
              <div className="flex gap-3">
                <div className="skeleton h-10 w-10" />
                <div className="flex-1 space-y-2 pt-1">
                  <div className="skeleton h-4 w-2/5" />
                  <div className="skeleton h-3 w-3/5" />
                </div>
              </div>
            </div>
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
            title={`No project matches “${searchText.trim()}”`}
            action={
              <Button variant="outline" onClick={() => setSearchText('')}>
                Clear the search
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((project) => (
            <li
              key={project.id}
              className={cn(
                'surface relative flex min-h-[8.5rem] flex-col p-5 transition-[border-color,box-shadow] duration-150 outline-2 outline-offset-2 outline-transparent hover:border-emerald-400 hover:shadow-md has-[h2_a:focus-visible]:outline-emerald-600',
                project.is_archived && 'bg-gray-50'
              )}
            >
              <div className="flex gap-3">
                <span
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg font-semibold',
                    project.is_archived ? 'bg-gray-200 text-gray-700' : 'bg-emerald-100 text-emerald-700'
                  )}
                >
                  {project.name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-gray-900 [overflow-wrap:anywhere]">
                    {/* The link covers the card, so the whole card opens the project. */}
                    <Link
                      to="/dashboard/projects/$projectId"
                      params={{ projectId: String(project.id) }}
                      className="after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none"
                    >
                      {project.name}
                    </Link>
                  </h2>
                  <p className="line-clamp-2 text-sm text-gray-600">{project.description || 'No description'}</p>
                </div>
              </div>
              <div className="mt-auto flex h-8 items-end justify-between gap-2 pt-3 text-xs text-gray-600">
                <span>
                  #{project.id}, created {formatDate(project.created_at)}
                </span>
                {isAdmin && (
                  <span className="relative z-10 -mb-2 -mr-2 flex">
                    {project.is_archived ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-xs"
                          onClick={() => void run(projectsApi.unarchive(project.id), 'Project restored', 'The project could not be restored')}
                        >
                          <ArchiveRestore />
                          Restore
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="hover:bg-red-50 hover:text-red-700"
                          aria-label={`Delete ${project.name}`}
                          title="Delete for good"
                          onClick={() => setPending({ action: 'delete', project })}
                        >
                          <Trash2 />
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Archive ${project.name}`}
                        title="Archive"
                        onClick={() => setPending({ action: 'archive', project })}
                      >
                        <Archive />
                      </Button>
                    )}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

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
        onConfirm={() => {
          if (!pending) return;
          return pending.action === 'delete'
            ? run(projectsApi.delete(pending.project.id), 'Project deleted', 'The project could not be deleted')
            : run(projectsApi.archive(pending.project.id), 'Project archived', 'The project could not be archived');
        }}
      />
    </div>
  );
}
