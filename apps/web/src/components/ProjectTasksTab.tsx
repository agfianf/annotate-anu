/** The tasks of a project, as a list or as a board, with the details of the chosen one next to them. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { lazy, Suspense, useCallback, useDeferredValue, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { Button } from '@/components/ui/button';
import { ListTodo, Pentagon, Plus, Search } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { tasksApi, type ProjectDetail, type Task } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { PREVIEW_IDS, previewsQuery } from '@/lib/previews';
import { useWarmUp, WARM_ROWS } from '@/hooks/useWarmUp';
import { invalidateShapes, invalidateWork, patchCachedTask, tasksQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import ConfirmationModal from './ConfirmationModal';
import type { Split } from './kanban/types';
import { PROJECT_ACTIONS_ID } from './projectActions';
import { TableView } from './table';
import { doDetailsCover } from './tasks/details-cover';
import { focusTask, onTaskArrow } from './tasks/task-focus';
import { filterTasks, NO_FILTER, pictureBatches, readSort, ROW_PICTURES, writeSort, type TaskSort } from './tasks/task-list';
import { TaskPanel } from './tasks/TaskPanel';
import { TasksBar, type TasksView } from './tasks/TasksBar';
import { TasksSkeleton } from './tasks/TasksSkeleton';

const KanbanBoard = lazy(() => import('./kanban').then((module) => ({ default: module.KanbanBoard })));
const SimplifyDialog = lazy(() => import('./simplify/SimplifyDialog').then((module) => ({ default: module.SimplifyDialog })));
const CreateTaskDialog = lazy(() => import('./create-task/CreateTaskDialog'));

const NO_PICTURES = new Map<number, number[]>();

/** The bar of the page can appear in the same moment as this section, so it is looked up again once both are there. */
const subscribeToNothing = () => () => undefined;
const findActions = () => document.getElementById(PROJECT_ACTIONS_ID);

export default function ProjectTasksTab({ project }: { project: ProjectDetail }) {
  const projectId = String(project.id);
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Not in the schema of the route, which lets it through. An id that is no longer there just opens nothing.
  const { task: chosen } = useSearch({ strict: false }) as { task?: string | number };
  const actionsElement = useSyncExternalStore(subscribeToNothing, findActions);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [sort, setSort] = useState(readSort);
  const [creatingIn, setCreatingIn] = useState<Split | undefined>(undefined);
  const [pending, setPending] = useState<{ action: 'archive' | 'delete'; task: Task } | null>(null);
  /** One task, or the whole project. */
  const [simplifying, setSimplifying] = useState<Task | 'project' | null>(null);
  const [view, setView] = useState<TasksView>(() =>
    localStorage.getItem(`projectTasksView-${projectId}`) === 'kanban' ? 'kanban' : 'table'
  );
  const { data: tasks, error, isFetching, refetch } = useQuery({
    ...tasksQuery(projectId, includeArchived),
    placeholderData: keepPreviousData,
  });
  const batches = useMemo(() => pictureBatches(tasks ?? [], PREVIEW_IDS), [tasks]);
  // The newest tasks tell whether the server has pictures at all. Without them no row keeps room for any.
  const { isError: hasNoPictures } = useQuery(previewsQuery('tasks', [...batches.values()].at(-1) ?? [], ROW_PICTURES));
  // Typing stays quick while hundreds of rows follow.
  const appliedFilter = useDeferredValue(filter);
  const shown = useMemo(() => filterTasks(tasks ?? [], appliedFilter), [tasks, appliedFilter]);

  useWarmUp(shown.slice(0, WARM_ROWS).map(({ id }) => ({ to: '/dashboard/projects/$projectId/tasks/$taskId', params: { projectId, taskId: String(id) } })));

  const canManage = project.user_role === 'owner' || project.user_role === 'maintainer';
  const canAnnotate = canManage || project.user_role === 'annotator';
  const isAdmin = user?.role === 'admin';
  const isFiltered = Object.values(appliedFilter).some(Boolean);
  const chosenTask = tasks?.find((task) => task.id === Number(chosen));
  // The board fills the window and its columns scroll, the list scrolls with the page.
  const isBoard = view === 'kanban' && shown.length > 0;

  const changeView = (next: TasksView) => {
    setView(next);
    localStorage.setItem(`projectTasksView-${projectId}`, next);
  };

  const changeSort = (next: TaskSort) => {
    setSort(next);
    writeSort(next);
  };

  const chosenNow = useCallback(() => (router.state.location.search as { task?: string | number }).task, [router]);

  /** Details that cover the page are a step in the history, so that going back closes them. Next to the list they are not. */
  const choose = useCallback(
    (taskId: number | undefined) => {
      if (Number(chosenNow()) === taskId) return;
      const isOnTop = (router.state.location.state as { isTaskOnTop?: boolean }).isTaskOnTop;
      if (taskId === undefined && isOnTop) return router.history.back();
      const covers = taskId !== undefined && doDetailsCover();
      void navigate({
        to: '.',
        search: ((search: object) => ({ ...search, task: taskId })) as never,
        replace: !covers,
        state: covers ? ({ isTaskOnTop: true } as never) : true,
        resetScroll: false,
      });
    },
    [navigate, router, chosenNow]
  );

  const closeDetails = useCallback(() => {
    focusTask(Number(chosenNow()));
    choose(undefined);
  }, [choose, chosenNow]);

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

  /** Says how it went, and whether it was done. */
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
      invalidateWork(queryClient, projectId);
      return isDone;
    },
    [queryClient, projectId]
  );

  const toggleArchive = useCallback(
    (task: Task) => {
      if (task.is_archived) void run(tasksApi.unarchive(task.id), 'Task restored', 'The task could not be restored');
      else setPending({ action: 'archive', task });
    },
    [run]
  );
  const askDelete = useCallback((task: Task) => setPending({ action: 'delete', task }), []);

  const actions = {
    projectId,
    canManage,
    chosenId: chosenTask?.id ?? null,
    batches: hasNoPictures ? NO_PICTURES : batches,
    onChoose: choose,
    onSplitChange: changeSplit,
    onAssigneeChange: changeAssignee,
    onSimplify: canAnnotate ? setSimplifying : undefined,
    onArchiveToggle: isAdmin ? toggleArchive : undefined,
    onDelete: isAdmin ? askDelete : undefined,
  };

  return (
    <div className="flex items-start">
      {canAnnotate &&
        actionsElement &&
        createPortal(
          <>
            {canManage && (
              <Button size="sm" onClick={() => setCreatingIn(null)}>
                <Plus />
                New task
              </Button>
            )}
            {!!tasks?.length && <ActionsMenu name={project.name} items={[{ icon: <Pentagon />, name: 'Simplify polygons', onClick: () => setSimplifying('project') }]} className="-mr-2" />}
          </>,
          actionsElement
        )}

      <div className={cn('@container min-w-0 flex-1', isBoard ? 'lg:flex lg:h-[calc(100dvh-69px)] lg:flex-col' : 'lg:min-h-[calc(100dvh-69px)]')}>
        <TasksBar
          tasks={tasks ?? []}
          shown={shown.length}
          userId={user?.id}
          filter={filter}
          onFilterChange={setFilter}
          sort={sort}
          onSortChange={changeSort}
          view={view}
          onViewChange={changeView}
          includeArchived={includeArchived}
          onIncludeArchivedChange={setIncludeArchived}
        />

        {!tasks && error ? (
          <ErrorState title="Could not load the tasks" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : !tasks ? (
          <TasksSkeleton />
        ) : tasks.length === 0 ? (
          <EmptyState
            icon={ListTodo}
            title={includeArchived ? 'No tasks, archived or active' : 'No tasks yet'}
            action={canManage && <Button onClick={() => setCreatingIn(null)}>Add images and create a task</Button>}
          >
            {canManage
              ? 'A task is a set of images, split into jobs that you hand out to people.'
              : 'The owner of this project has not created any work yet.'}
          </EmptyState>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No task matches the filter"
            action={
              <Button variant="outline" onClick={() => setFilter(NO_FILTER)}>
                Clear the filter
              </Button>
            }
          />
        ) : (
          <div
            className={cn(isBoard && 'lg:min-h-0 lg:flex-1')}
            onKeyDown={onTaskArrow}
            // The details follow once the key is up, so that holding it down does not load every task on the way.
            onKeyUp={(event) => {
              const { task } = (event.target as HTMLElement).dataset;
              if (task && chosenTask && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) choose(Number(task));
            }}
          >
            {isBoard ? (
              <Suspense fallback={<div className="h-[500px]" />}>
                <KanbanBoard {...actions} tasks={shown} sort={sort} isFiltered={isFiltered} onCreateTask={setCreatingIn} />
              </Suspense>
            ) : (
              <TableView {...actions} tasks={shown} sort={sort} />
            )}
          </div>
        )}
      </div>

      {chosenTask && (
        <TaskPanel
          key={chosenTask.id}
          task={chosenTask}
          userId={user?.id}
          projectId={projectId}
          canManage={canManage}
          onClose={closeDetails}
          onSplitChange={changeSplit}
          onAssigneeChange={changeAssignee}
        />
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
      {simplifying && (
        <Suspense fallback={null}>
          <SimplifyDialog
            places={[simplifying === 'project' ? { name: 'the whole project', scope: {} } : { name: `“${simplifying.name}”`, scope: { task_ids: [simplifying.id] } }]}
            projectId={projectId}
            onClose={() => setSimplifying(null)}
            onChanged={() => invalidateShapes(queryClient)}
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
        onConfirm={async () => {
          if (!pending) return;
          const { id } = pending.task;
          const isGone =
            pending.action === 'delete'
              ? await run(tasksApi.delete(id), 'Task deleted', 'The task could not be deleted')
              : (await run(tasksApi.archive(id), 'Task archived', 'The task could not be archived')) && !includeArchived;
          if (isGone && Number(chosenNow()) === id) choose(undefined);
        }}
      />
    </div>
  );
}
