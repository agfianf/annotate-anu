import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { SoftTag } from '@/components/ui/SoftTag';
import { StateDot } from '@/components/ui/StateDot';
import { encodeExploreView } from '@/hooks/useExploreUrlSync';
import { filterSnapshotToContract } from '@/lib/explore-filter-contract';
import { formatFileSize, getExportModeLabel, getOutputFormatLabel } from '@/lib/export-client';
import { formatRelativeTime, plural } from '@/lib/format';
import { inSplitOrder } from '@/lib/export-diff';
import { cn } from '@/lib/utils';
import type { Export } from '@/types/export';

/** The columns of the list, for its rows and for their names above it. */
export const EXPORT_COLUMNS = '@min-[760px]:grid @min-[760px]:gap-x-6 @min-[760px]:grid-cols-[minmax(0,1fr)_88px_56px_88px_72px_104px_32px]';

interface ExportRowProps {
  item: Export;
  projectId: number | string;
  isDownloading: boolean;
  onDownload: () => void;
  onDelete: () => void;
  /** Set while two exports are being picked to compare. */
  compare?: { isChosen: boolean; isDisabled: boolean; onToggle: () => void };
  /** A line below the facts. */
  children?: ReactNode;
}

function Chips({ items }: { items: { id: string; name: string; color: string }[] }) {
  return items.map(({ id, name, color }) => <SoftTag key={id} name={name} color={color} title={name} />);
}

export function ExportRow({ item, projectId, isDownloading, onDownload, onDelete, compare, children }: ExportRowProps) {
  const { summary, resolved_metadata: resolved, classification_config: mapping } = item;
  const title = `Export ${item.version_number || 1}`;
  const author = item.created_by_user && (item.created_by_user.full_name || item.created_by_user.email);
  const splits = inSplitOrder(summary?.split_counts ?? {}).filter(([, count]) => count > 0);
  const hasSplits = splits.some(([split]) => split !== 'none');
  const withCategory = (tags: NonNullable<typeof resolved>['tags']) =>
    tags.map((tag) => ({ ...tag, name: tag.category_name ? `${tag.category_name}: ${tag.name}` : tag.name }));
  const isRunning = item.status === 'pending' || item.status === 'processing';

  /** A number under its column, or with its word where there are no columns. */
  const number = (value: string | undefined, word: string) => (
    <span className="type-figure text-gray-900 @min-[760px]:text-right">
      {value}
      {value && word && <span className="text-gray-600 @min-[760px]:sr-only"> {word}</span>}
    </span>
  );

  return (
    <li className={cn('relative flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-rule py-3 pl-4 pr-[13px] sm:pl-6 sm:pr-[21px]', EXPORT_COLUMNS)}>
      <div className="flex min-w-0 gap-3 @max-[760px]:basis-full @max-[760px]:pr-9">
        {compare && (
          <input
            type="checkbox"
            aria-label={`Compare ${title}`}
            className="mt-0.5 size-4 shrink-0 accent-brand-600"
            checked={compare.isChosen}
            disabled={compare.isDisabled}
            onChange={compare.onToggle}
          />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="type-name text-gray-900">{title}</p>
          {item.message && <p title={item.message} className="line-clamp-2 text-sm text-gray-900">{item.message}</p>}
          <p className="text-xs text-gray-600">
            {getExportModeLabel(item.export_mode)} as {getOutputFormatLabel(item.output_format)}
            {item.include_images && ', with image files'}. {author ? `${author}, ` : ''}
            <span title={new Date(item.created_at).toLocaleString()}>{formatRelativeTime(item.created_at)}</span>
          </p>
          {item.status === 'failed' && <p className="break-words text-xs text-gray-600">{item.error_message || 'The server did not say why'}</p>}
          {(hasSplits || !!resolved?.tags.length || !!resolved?.excluded_tags.length || !!resolved?.labels.length || mapping) && (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-gray-600">
              {hasSplits && (
                <span className="type-figure mr-2">
                  {splits.map(([split, count]) => `${split === 'none' ? 'no split' : split} ${count.toLocaleString()}`).join(', ')}
                </span>
              )}
              {resolved && (
                <>
                  {resolved.tags.length > 0 && (resolved.filter_summary?.include_match_mode === 'AND' ? 'All of' : 'Any of')}
                  <Chips items={withCategory(resolved.tags)} />
                  {resolved.excluded_tags.length > 0 && 'without'}
                  <Chips items={withCategory(resolved.excluded_tags)} />
                  {resolved.labels.length > 0 && 'Labels'}
                  <Chips items={resolved.labels} />
                </>
              )}
              {mapping?.mode === 'categorized' && 'Classes from a tag category'}
              {mapping?.mode === 'free_form' && plural(Object.keys(mapping.class_mapping ?? {}).length, 'own class', 'own classes')}
            </p>
          )}
          {children}
          <Link
            to="/dashboard/projects/$projectId"
            params={{ projectId: String(projectId) }}
            search={{ tab: 'explore', view: encodeExploreView({ filters: filterSnapshotToContract(item.filter_snapshot) }) }}
            className="inline-block rounded-xs text-sm font-medium text-brand-700 hover:underline"
          >
            See these images
          </Link>
        </div>
      </div>
      {item.status === 'completed' ? <StateDot tone="good">Ready</StateDot> : isRunning ? <StateDot tone="busy">Building</StateDot> : <StateDot tone="bad">Failed</StateDot>}
      {number(summary?.image_count.toLocaleString(), summary?.image_count === 1 ? 'image' : 'images')}
      {number(summary?.annotation_count.toLocaleString(), summary?.annotation_count === 1 ? 'annotation' : 'annotations')}
      {number(item.artifact_size_bytes ? formatFileSize(item.artifact_size_bytes) : undefined, '')}
      <span className="flex justify-end @max-[760px]:ml-auto">
        {item.status === 'completed' && (
          <Button variant="open" size="sm" className="w-full min-w-22" aria-label={`Download ${title.toLowerCase()}`} onClick={onDownload} isLoading={isDownloading}>
            Download
          </Button>
        )}
      </span>
      <span className="@max-[760px]:absolute @max-[760px]:right-2 @max-[760px]:top-3">
        <ActionsMenu className="size-8" label={`More for ${title.toLowerCase()}`} items={[{ name: 'Delete', icon: <Trash2 />, onClick: onDelete, isDanger: true }]} />
      </span>
    </li>
  );
}
