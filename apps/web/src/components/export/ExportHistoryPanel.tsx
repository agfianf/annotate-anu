/** The exports of a project: download one again, see its images, or compare two versions. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { ArrowLeftRight, Download, GitBranch, List } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { getApiErrorMessage } from '@/lib/api-error';
import { downloadExportArtifact, exportsApi } from '@/lib/export-client';
import type { Export, ExportMode, ExportSortBy, SortOrder } from '@/types/export';
import { cn } from '@/lib/utils';
import { ExportDiffModal } from './ExportDiffModal';
import { ExportRow } from './ExportRow';
import { ExportTimelineView } from './ExportTimelineView';

type ViewMode = 'list' | 'timeline';
const VIEW_KEY = 'exportHistoryViewMode';
const isRunning = ({ status }: Export) => status === 'pending' || status === 'processing';
const byAge = (a: Export, b: Export) => Date.parse(a.created_at) - Date.parse(b.created_at);

export function ExportHistoryPanel({ projectId }: { projectId: number | string }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<ExportMode | 'all'>('all');
  const [sort, setSort] = useState('created_at-desc');
  const [view, setView] = useState<ViewMode>(() => (localStorage.getItem(VIEW_KEY) === 'timeline' ? 'timeline' : 'list'));
  /** Exports picked to compare, or null when none are being picked. */
  const [picked, setPicked] = useState<string[] | null>(null);
  const [compared, setCompared] = useState<[Export, Export] | null>(null);
  const [toDelete, setToDelete] = useState<Export | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [sortBy, sortOrder] = sort.split('-') as [ExportSortBy, SortOrder];
  const { data, error, isFetching, isPlaceholderData, refetch } = useQuery({
    queryKey: ['exports', String(projectId), mode, sort],
    queryFn: () =>
      exportsApi
        .list(projectId, { pageSize: 50, exportMode: mode === 'all' ? undefined : mode, sortBy, sortOrder })
        .then(({ exports }) => exports),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchInterval: ({ state }) => (state.data?.some(isRunning) ? 2000 : false),
  });

  const changeView = (next: ViewMode) => {
    setView(next);
    setPicked(null);
    localStorage.setItem(VIEW_KEY, next);
  };

  const download = async (item: Export) => {
    if (item.status !== 'completed') return;
    setDownloadingId(item.id);
    try {
      await downloadExportArtifact(projectId, item.id, `export_${item.export_mode}_${item.id.slice(0, 8)}.zip`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The file could not be downloaded'));
    } finally {
      setDownloadingId(null);
    }
  };

  const remove = async (item: Export) => {
    try {
      await exportsApi.delete(projectId, item.id);
      toast.success('Export deleted');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The export could not be deleted'));
    }
    void queryClient.invalidateQueries({ queryKey: ['exports', String(projectId)] });
  };

  const compare = () => {
    const chosen = data?.filter(({ id }) => picked?.includes(id)).sort(byAge);
    if (chosen?.length === 2) setCompared([chosen[0], chosen[1]]);
  };

  if (!data) {
    return error ? (
      <ErrorState title="Could not load the exports" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
    ) : (
      <div role="status" aria-label="Loading the exports" className="divide-y divide-gray-100">
        {[0, 1, 2].map((row) => (
          <div key={row} className="space-y-2.5 px-5 py-4">
            <div className="skeleton h-5 w-64" />
            <div className="skeleton h-4 w-80 max-w-full" />
          </div>
        ))}
      </div>
    );
  }

  if (data.length === 0 && mode === 'all') {
    return (
      <EmptyState
        icon={Download}
        title="No exports yet"
        action={
          <Link
            to="/dashboard/projects/$projectId"
            params={{ projectId: String(projectId) }}
            search={{ tab: 'explore' }}
            className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Choose images in Explore
          </Link>
        }
      >
        In Explore, filter the images you want and press Export. Every export is kept here.
      </EmptyState>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-5 py-3">
        <select
          aria-label="Kind of export"
          className="field !w-auto !py-1.5 text-sm"
          value={mode}
          onChange={(event) => setMode(event.target.value as ExportMode | 'all')}
        >
          <option value="all">All kinds</option>
          <option value="detection">Detection</option>
          <option value="segmentation">Segmentation</option>
          <option value="classification">Classification</option>
        </select>
        {view === 'list' && (
          <select
            aria-label="Order"
            className="field !w-auto !py-1.5 text-sm"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="created_at-desc">Newest first</option>
            <option value="created_at-asc">Oldest first</option>
            <option value="version_number-desc">Highest version first</option>
            <option value="version_number-asc">Lowest version first</option>
          </select>
        )}
        <div className="ml-auto flex items-center gap-2">
          {picked ? (
            <>
              <span className="text-sm text-gray-700" aria-live="polite">
                {picked.length < 2 ? `Pick ${2 - picked.length} to compare` : ''}
              </span>
              <Button size="sm" onClick={compare} disabled={picked.length !== 2}>
                Compare
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>
                Cancel
              </Button>
            </>
          ) : (
            view === 'list' &&
            data.length >= 2 && (
              <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
                <ArrowLeftRight />
                Compare two
              </Button>
            )
          )}
          <div className="flex rounded-lg bg-gray-100 p-0.5 dark:bg-canvas" role="group" aria-label="View">
            {([['list', 'List', List], ['timeline', 'Timeline', GitBranch]] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => changeView(id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium transition-colors',
                  view === id ? 'bg-white dark:bg-gray-200 text-gray-900 shadow-sm' : 'text-gray-700 hover:text-gray-900'
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {data.length === 0 ? (
        <EmptyState
          title="No exports of this kind"
          action={
            <Button variant="outline" onClick={() => setMode('all')}>
              Show all kinds
            </Button>
          }
        />
      ) : view === 'timeline' ? (
        <div className="p-5">
          <ExportTimelineView
            exports={data}
            filterMode={mode}
            onDiffClick={(a, b) => setCompared([a, b])}
            onDownload={(item) => void download(item)}
          />
        </div>
      ) : (
        <ul className={cn('divide-y divide-gray-100 transition-opacity', isPlaceholderData && 'opacity-60')}>
          {data.map((item) => (
            <ExportRow
              key={item.id}
              item={item}
              projectId={projectId}
              isDownloading={downloadingId === item.id}
              onDownload={() => void download(item)}
              onDelete={() => setToDelete(item)}
              compare={
                picked
                  ? {
                      isChosen: picked.includes(item.id),
                      isDisabled: picked.length === 2 && !picked.includes(item.id),
                      onToggle: () =>
                        setPicked(picked.includes(item.id) ? picked.filter((id) => id !== item.id) : [...picked, item.id]),
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      <ExportDiffModal
        isOpen={compared !== null}
        onClose={() => setCompared(null)}
        exportA={compared?.[0] ?? null}
        exportB={compared?.[1] ?? null}
      />
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete version ${toDelete?.version_number || 1}?`}
        message="The file is deleted from the server. The images and annotations in the project stay as they are."
        confirmText="Delete export"
        isDangerous
      />
    </>
  );
}
