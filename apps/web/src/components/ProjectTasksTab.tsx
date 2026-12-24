/** The tasks of a project, as tables or as a board. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { lazy, Suspense, useCallback, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { LayoutGrid, ListTodo, Plus, RefreshCw, Table2 } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { tasksApi, type ProjectDetail, type Task } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { invalidateWork, patchCachedTask, tasksQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import ConfirmationModal from './ConfirmationModal';
import type { Split } from './kanban/types';
import { TableSkeleton, TableView } from './table';
import Toggle from './Toggle';

const KanbanBoard = lazy(() => import('./kanban').then((module) => ({ default: module.KanbanBoard })));
const CreateTaskDialog = lazy(() => import('./create-task/CreateTaskDialog'));

type View = 'table' | 'kanban';

const VIEWS: { id: View; label: string; icon: typeof Table2 }[] = [
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'kanban', label: 'Kanban', icon: LayoutGrid },
];

export default function ProjectTasksTab({ project }: { project: ProjectDetail }) {
  const projectId = String(project.id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [creatingIn, setCreatingIn] = useState<Split | undefined>(undefined);
  const [pending, setPending] = useState<{ action: 'archive' | 'delete'; task: Task } | null>(null);
  const [view, setView] = useState<View>(() =>
    localStorage.getItem(`projectTasksView-${projectId}`) === 'kanban' ? 'kanban' : 'table'
  );
  const { data: tasks, error, isFetching, refetch } = useQuery({
    ...tasksQuery(projectId, includeArchived),
    placeholderData: keepPreviousData,
  });

  const canManage = project.user_role === 'owner' || project.user_role === 'maintainer';
  const isAdmin = user?.role === 'admin';

  const changeView = (next: View) => {
    setView(next);
    localStorage.setItem(`projectTasksView-${projectId}`, next);
  };

  const openTask = useCallback(
    (taskId: number) =>
      navigate({
        to: '/dashboard/projects/$projectId/tasks/$taskId',
        params: { projectId, taskId: String(taskId) },
      }),
    [navigate, projectId]
  );

  /** Show the change at once; when the server refuses it, reload what is true. */
  const change = useCallback(
    async (taskId: number, patch: Partial<Task>, save: () => Promise<Task>, done: string, failed: string) => {
      patchCachedTask(queryClient, projectId, taskId, patch);
      try {
        const saved = await save();
        patchCachedTask(queryClient, projectId, taskId, { split: saved.split, assignee_id: saved.assignee_id });
        toast.success(done);
      } catch (err) {
        toast.error(getApiErrorMessage(err, failed));
      }
      void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] });
    },
    [queryClient, projectId]
  );

  const changeSplit = useCallback(
    (taskId: number, split: Split) =>
      change(
        taskId,
        { split },
        () => tasksApi.update(taskId, { split }),
        split ? `Moved to ${split}` : 'Removed from its split',
        'The split could not be changed'
      ),
    [change]
  );

  const changeAssignee = useCallback(
    (taskId: number, assigneeId: string | null) =>
      change(
        taskId,
        { assignee_id: assigneeId, assignee: null },
        () => tasksApi.assign(taskId, assigneeId),
        assigneeId ? 'Task assigned' : 'Task unassigned',
        'The assignee could not be changed'
      ),
    [change]
  );

  const run = async (request: Promise<unknown>, done: string, failed: string) => {
    try {
      await request;
      toast.success(done);
    } catch (err) {
      toast.error(getApiErrorMessage(err, failed));
    }
    invalidateWork(queryClient, projectId);
  };

  const toggleArchive = (task: Task) => {
    if (task.is_archived) void run(tasksApi.unarchive(task.id), 'Task restored', 'The task could not be restored');
    else setPending({ action: 'archive', task });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex rounded-lg bg-gray-900/5 p-0.5" role="group" aria-label="View">
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => changeView(id)}
              aria-pressed={view === id}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                view === id ? 'bg-white text-emerald-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
        <Toggle checked={includeArchived} onChange={setIncludeArchived} label="Show archived" size="sm" />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            void refetch();
            void queryClient.invalidateQueries({ queryKey: ['jobs'] });
          }}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={isFetching ? 'animate-spin' : ''} />
        </Button>
        {canManage && (
          <Button className="ml-auto" onClick={() => setCreatingIn(null)}>
            <Plus />
            New task
          </Button>
        )}
      </div>

      {!tasks && error ? (
        <div className="surface">
          <ErrorState title="Could not load the tasks" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        </div>
      ) : !tasks ? (
        <div className="surface overflow-hidden">
          <TableSkeleton />
        </div>
      ) : tasks.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={ListTodo}
            title={includeArchived ? 'No tasks, archived or active' : 'No tasks yet'}
            action={canManage && <Button onClick={() => setCreatingIn(null)}>Add images and create a task</Button>}
          >
            {canManage
              ? 'A task is a set of images, split into jobs that you hand out to people.'
              : 'The owner of this project has not created any work yet.'}
          </EmptyState>
        </div>
      ) : view === 'table' ? (
        <TableView
          projectId={projectId}
          tasks={tasks}
          canManage={canManage}
          onSplitChange={changeSplit}
          onAssigneeChange={changeAssignee}
          onTaskClick={openTask}
          onCreateTask={setCreatingIn}
          onArchiveToggle={isAdmin ? toggleArchive : undefined}
          onDelete={isAdmin ? (task) => setPending({ action: 'delete', task }) : undefined}
        />
      ) : (
        <Suspense fallback={<div className="h-[500px]" />}>
          <KanbanBoard
            tasks={tasks}
            canManage={canManage}
            onSplitChange={changeSplit}
            onTaskClick={openTask}
            onCreateTask={setCreatingIn}
          />
        </Suspense>
      )}

      {creatingIn !== undefined && (
        <Suspense fallback={null}>
          <CreateTaskDialog
            project={project}
            initialSplit={creatingIn}
            suggestedName={`Task ${(tasks?.length ?? 0) + 1}`}
            onClose={() => setCreatingIn(undefined)}
          />
        </Suspense>
      )}
      <ConfirmationModal
        isOpen={pending !== null}
        onClose={() => setPending(null)}
        title={pending?.action === 'delete' ? 'Delete this task?' : 'Archive this task?'}
        message={
          pending?.action === 'delete'
            ? `“${pending.task.name}” and all its jobs and annotations are deleted for good. This cannot be undone.`
            : `“${pending?.task.name}” is hidden from the list. You can restore it at any time with “Show archived”.`
        }
        confirmText={pending?.action === 'delete' ? 'Delete task' : 'Archive task'}
        isDangerous={pending?.action === 'delete'}
        onConfirm={() => {
          if (!pending) return;
          return pending.action === 'delete'
            ? run(tasksApi.delete(pending.task.id), 'Task deleted', 'The task could not be deleted')
            : run(tasksApi.archive(pending.task.id), 'Task archived', 'The task could not be archived');
        }}
      />
    </div>
  );
}
