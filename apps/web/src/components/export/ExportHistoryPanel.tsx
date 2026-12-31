/** The exports of a project: download one again, see its images, or compare two. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { RowsSkeleton } from '@/components/project-config/ConfigSkeleton';
import { HeaderPlace, ListHead } from '@/components/project-config/ListParts';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Choice } from '@/components/ui/Choice';
import { FilterMenu } from '@/components/ui/FilterMenu';
import { Download } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { getApiErrorMessage } from '@/lib/api-error';
import { downloadExportArtifact, exportsApi } from '@/lib/export-client';
import type { Export, ExportMode, ExportSortBy, SortOrder } from '@/types/export';
import { cn } from '@/lib/utils';
import { ExportDiffModal } from './ExportDiffModal';
import { EXPORT_TOOLS_ID } from './export-tools';
import { EXPORT_COLUMNS, ExportRow } from './ExportRow';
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
      <RowsSkeleton label="Loading the exports" rows={5} className="h-20" />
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
            className={buttonVariants()}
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
      <HeaderPlace id={EXPORT_TOOLS_ID}>
        {picked ? (
          <>
            <span className="text-sm text-gray-600" aria-live="polite">
              {picked.length < 2 ? `Pick ${2 - picked.length} to compare` : ''}
            </span>
            <Button size="sm" variant="ghost" onClick={() => setPicked(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={compare} disabled={picked.length !== 2}>
              Compare
            </Button>
          </>
        ) : (
          <>
            {view === 'list' && data.length >= 2 && (
              <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
                Compare two
              </Button>
            )}
            <Choice label="View" value={view} onChange={(value) => changeView(value as ViewMode)}>
              <option value="list">List</option>
              <option value="timeline">Timeline</option>
            </Choice>
            {view === 'list' && (
              <Choice label="Order" value={sort} onChange={setSort}>
                <option value="created_at-desc">Newest first</option>
                <option value="created_at-asc">Oldest first</option>
                <option value="version_number-desc">Highest number first</option>
                <option value="version_number-asc">Lowest number first</option>
              </Choice>
            )}
            {/* It is at the right edge here, so its menu opens to the left */}
            <span className="[&_[role=dialog]]:left-auto [&_[role=dialog]]:right-0">
              <FilterMenu count={mode === 'all' ? 0 : 1} onClear={() => setMode('all')}>
                <Choice isField label="Kind of export" value={mode} onChange={(value) => setMode(value as ExportMode | 'all')}>
                  <option value="all">All kinds</option>
                  <option value="detection">Detection</option>
                  <option value="segmentation">Segmentation</option>
                  <option value="classification">Classification</option>
                </Choice>
              </FilterMenu>
            </span>
          </>
        )}
      </HeaderPlace>

      {data.length > 0 && (
        <ListHead
          className={cn('@max-[760px]:hidden', EXPORT_COLUMNS)}
          columns={
            <>
              <span>Export</span>
              <span>Status</span>
              <span className="text-right">Images</span>
              <span className="text-right">Annotations</span>
              <span className="text-right">Size</span>
            </>
          }
        />
      )}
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
        <ExportTimelineView
          exports={data}
          projectId={projectId}
          downloadingId={downloadingId}
          onCompare={(older, newer) => setCompared([older, newer])}
          onDownload={(item) => void download(item)}
          onDelete={setToDelete}
        />
      ) : (
        <ul aria-label="Exports" className={cn('transition-opacity', isPlaceholderData && 'opacity-60')}>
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

      <ExportDiffModal exports={compared} onClose={() => setCompared(null)} />
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete export ${toDelete?.version_number || 1}?`}
        message="The file is deleted from the server. The images and annotations in the project stay as they are."
        confirmText="Delete export"
        isDangerous
      />
    </>
  );
}
