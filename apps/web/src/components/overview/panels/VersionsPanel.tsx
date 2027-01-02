/** How the approved images differ from the newest version, and the last versions with their downloads. */

import { PanelError } from '@/components/home/parts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { DifferenceBar } from '@/components/versions/DifferenceBar';
import { DownloadDialog } from '@/components/versions/DownloadDialog';
import { Remark } from '@/components/versions/Remark';
import { shortDate } from '@/components/versions/dates';
import { VersionState } from '@/components/versions/VersionState';
import { getApiErrorMessage } from '@/lib/api-error';
import { changesText } from '@/lib/dataset-versions';
import { versionsQuery, type DatasetVersion } from '@/lib/dataset-versions-client';
import { plural } from '@/lib/format';
import { readLookImages, versionsNowQuery, type VersionsNow } from '@/lib/overview-client';
import { MOST_IN_ADDRESS } from '@/lib/overview-figures';
import { versionsFinding, versionsLegend } from '@/lib/overview-work';
import { cn } from '@/lib/utils';
import { isMaintainer, type PanelProps } from '../panel';
import { explorePlace } from './explore-places';
import { sayNothingIsLeft } from './useLookActions';
import { Found, StripLink } from './WorkParts';
import { PADDED, ROW } from './work-parts';

const VERSIONS = 3;
const NO_FILTER = { search: '', person: '' };
const DOTS = { new: 'bg-brand-500', changed: 'bg-amber-500', same: 'bg-track', gone: 'border border-gray-500' } as Record<string, string>;

export function VersionsEnd({ project }: PanelProps) {
  const { data } = useInfiniteQuery(versionsQuery(project.id, NO_FILTER));
  const ready = data?.pages[0].versions.filter(({ state }) => state === 'frozen') ?? [];
  const params = { projectId: String(project.id) };
  return ready.length > 1 ? (
    <StripLink to="/dashboard/projects/$projectId" params={params} search={{ tab: 'versions', version: ready[0].id, from: 'previous' }}>
      Compare versions
    </StripLink>
  ) : (
    <StripLink to="/dashboard/projects/$projectId" params={params} search={{ tab: 'versions' }}>
      All versions
    </StripLink>
  );
}

/** Shows the approved images with objects that are there twice in Explore. Which ones is only asked for when somebody wants to see them. */
function DrawnTwice({ objects, projectId, canFix }: { objects: number; projectId: number; canFix: boolean }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [isBusy, setIsBusy] = useState(false);
  const open = async () => {
    setIsBusy(true);
    try {
      const { shared_image_ids } = await readLookImages(projectId, 'twice', true);
      if (shared_image_ids.length === 0) sayNothingIsLeft(client, projectId);
      else await navigate(explorePlace(projectId, { image_uids: [...new Set(shared_image_ids)].slice(0, MOST_IN_ADDRESS) }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The images could not be found'));
    }
    setIsBusy(false);
  };
  return (
    <Remark tone="warning" className="mt-4">
      {plural(objects, 'object')} on these images {objects === 1 ? 'seems' : 'seem'} to be drawn twice.{' '}
      {canFix && (
        <button type="button" disabled={isBusy} onClick={() => void open()} className="font-medium text-brand-700 hover:underline disabled:opacity-50">
          {objects === 1 ? 'Fix it first' : 'Fix them first'}
        </button>
      )}
    </Remark>
  );
}

function Now({ now, project }: { now: VersionsNow; project: PanelProps['project'] }) {
  const { since, newest, drawn_twice } = now;
  const canCreate = isMaintainer(project.user_role);
  const isFirst = newest === null;
  const approved = since.new + since.changed + since.same;
  const isSame = !isFirst && since.new + since.changed + since.gone === 0;
  const legend = isFirst ? [] : versionsLegend(since);
  return (
    <div className={PADDED}>
      <Found detail={isFirst && 'A version keeps the images and annotations as they are now, so that you can download the same ones later.'}>{versionsFinding(now)}</Found>
      {!isFirst && approved > 0 && <DifferenceBar counts={since} className="mt-4 h-3" />}
      {legend.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-900">
          {legend.map(({ name, number }) => (
            <li key={name} className="flex items-center gap-2">
              <span aria-hidden="true" className={cn('size-2.5 rounded-xs', DOTS[name])} />
              {number.toLocaleString()} {name}
            </li>
          ))}
        </ul>
      )}
      {!!drawn_twice && approved > 0 && <DrawnTwice objects={drawn_twice} projectId={project.id} canFix={canCreate} />}
      {approved > 0 && !isSame && (canCreate ? (
        <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'versions', version: 'new' }} className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'mt-4')}>
          Create version
        </Link>
      ) : (
        <p className="mt-4 text-sm text-gray-600">A maintainer makes the {isFirst ? 'first' : 'next'} version.</p>
      ))}
    </div>
  );
}

const COLUMNS = 'grid min-h-[84px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 @min-[680px]:grid-cols-[minmax(0,1fr)_96px_112px_200px_104px] @min-[680px]:py-2';

function Version({ version, projectId, onDownload }: { version: DatasetVersion; projectId: number; onDownload: () => void }) {
  const { id, number, note, state, error, changes, images, label_count, created_by, created_at } = version;
  const place = 'col-start-2 row-start-1 @min-[680px]:col-start-5';
  const figure = (count: number, noun: string) => (
    <span className="type-figure text-gray-900">
      {count.toLocaleString()} <span className="text-gray-600">{count === 1 ? noun : `${noun}s`}</span>
    </span>
  );
  return (
    <li className={cn(ROW, COLUMNS)}>
      <span className="min-w-0">
        <span className="type-name block text-gray-900">Version {number}</span>
        {note && (
          <span title={note} className="block truncate text-sm text-gray-900">
            {note}
          </span>
        )}
        <span className="block truncate text-xs text-gray-600">
          {created_by && `${created_by}, `}
          {shortDate(created_at)}
        </span>
      </span>
      {state === 'frozen' ? (
        <span className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 @min-[680px]:contents">
          {figure(images, 'image')}
          {figure(label_count, 'object')}
          <span title={changes ? `Compared with version ${changes.number}` : undefined} className={cn('min-w-0', changes && '@max-[420px]:w-full @min-[420px]:flex-1')}>
            {changes ? (
              <>
                <DifferenceBar counts={changes} className="mb-1.5" />
                <span className="type-figure block text-gray-600">{changesText(changes)}</span>
              </>
            ) : (
              <span className="text-xs text-gray-600">{number === 1 && 'The first one'}</span>
            )}
          </span>
        </span>
      ) : (
        <span className="col-span-2 min-w-0 @min-[680px]:col-span-3">
          <VersionState state={state} />
          {error && (
            <span title={error} className="line-clamp-2 text-xs text-gray-600 [overflow-wrap:anywhere]">
              {error}
            </span>
          )}
        </span>
      )}
      {state === 'frozen' ? (
        <Button variant="open" size="sm" className={place} aria-label={`Download version ${number}`} onClick={onDownload}>
          Download
        </Button>
      ) : (
        <Link to="/dashboard/projects/$projectId" params={{ projectId: String(projectId) }} search={{ tab: 'versions', version: id }} aria-label={`Open version ${number}`} className={cn(buttonVariants({ variant: 'open', size: 'sm' }), place)}>
          Open
        </Link>
      )}
    </li>
  );
}

const ListSkeleton = () => (
  <div role="status" aria-label="Loading">
    {Array.from({ length: VERSIONS }, (_, index) => (
      <div key={index} className={cn(ROW, 'flex h-[143px] items-center @min-[420px]:h-[119px] @min-[680px]:h-[84px] justify-between gap-4')}>
        <div className="space-y-2">
          <div className="skeleton h-4 w-24" />
          <div className="skeleton h-3 w-40" />
        </div>
        <div className="skeleton h-9 w-24" />
      </div>
    ))}
  </div>
);

export function VersionsPanel({ project }: PanelProps) {
  const now = useQuery(versionsNowQuery(project.id));
  const list = useInfiniteQuery(versionsQuery(project.id, NO_FILTER));
  const [toDownload, setToDownload] = useState<DatasetVersion | null>(null);
  const versions = list.data?.pages[0].versions.slice(0, VERSIONS);
  if (now.error && !now.data && list.error && !versions) {
    const both = { error: now.error, isFetching: now.isFetching || list.isFetching, refetch: () => Promise.all([now.refetch(), list.refetch()]) };
    return <PanelError title="Could not load the versions" query={both} />;
  }
  /** Without any version, what could go into the first one has the panel for itself. */
  const isAlone = versions?.length === 0;
  return (
    <div className="@container h-full">
      <div className={cn('grid h-full', !isAlone && '@min-[760px]:grid-cols-[minmax(272px,2fr)_minmax(0,5fr)]')}>
        <div className={cn(!isAlone && 'border-rule @max-[760px]:border-b @min-[760px]:border-r')}>
          {now.data ? (
            <Now now={now.data} project={project} />
          ) : now.error ? (
            <PanelError title="Could not compare the images" query={now} />
          ) : (
            <div role="status" aria-label="Loading" className={PADDED}>
              <div className="skeleton h-[52px] w-72 max-w-full" />
              <div className="skeleton mt-4 h-3" />
              <div className="skeleton mt-4 h-9 w-32" />
            </div>
          )}
        </div>
        {!isAlone && (
          <div className="@container min-w-0">
            {versions ? (
              <ul>
                {versions.map((version) => (
                  <Version key={version.id} version={version} projectId={project.id} onDownload={() => setToDownload(version)} />
                ))}
              </ul>
            ) : list.error ? (
              <PanelError title="Could not load the versions" query={list} />
            ) : (
              <ListSkeleton />
            )}
          </div>
        )}
      </div>
      {toDownload && <DownloadDialog projectId={project.id} version={toDownload} canSend={isMaintainer(project.user_role)} onClose={() => setToDownload(null)} />}
    </div>
  );
}
