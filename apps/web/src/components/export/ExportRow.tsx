import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Download, Loader2, Trash2 } from '@/components/ui/icons';
import { encodeExploreView } from '@/hooks/useExploreUrlSync';
import { filterSnapshotToContract } from '@/lib/explore-filter-contract';
import { formatFileSize, getExportModeLabel, getOutputFormatLabel } from '@/lib/export-client';
import { formatRelativeTime, plural } from '@/lib/format';
import { inSplitOrder } from '@/lib/export-diff';
import type { Export } from '@/types/export';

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
  return items.map(({ id, name, color }) => (
    <span key={id} className="inline-flex items-center gap-1.5 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-800">
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      {name}
    </span>
  ));
}

export function ExportRow({ item, projectId, isDownloading, onDownload, onDelete, compare, children }: ExportRowProps) {
  const { summary, resolved_metadata: resolved, classification_config: mapping } = item;
  const title = `Export ${item.version_number || 1}`;
  const author = item.created_by_user && (item.created_by_user.full_name || item.created_by_user.email);
  const splits = inSplitOrder(summary?.split_counts ?? {}).filter(([, count]) => count > 0);
  const withCategory = (tags: NonNullable<typeof resolved>['tags']) =>
    tags.map((tag) => ({ ...tag, name: tag.category_name ? `${tag.category_name}: ${tag.name}` : tag.name }));
  const facts = [
    summary && plural(summary.image_count, 'image'),
    summary && plural(summary.annotation_count, 'annotation'),
    item.include_images ? 'with image files' : null,
    item.artifact_size_bytes ? formatFileSize(item.artifact_size_bytes) : null,
  ].filter(Boolean);
  const isRunning = item.status === 'pending' || item.status === 'processing';

  return (
    <li className="flex items-start gap-3 px-5 py-4">
      {compare && (
        <input
          type="checkbox"
          aria-label={`Compare ${title}`}
          className="mt-1 h-4 w-4 accent-brand-600"
          checked={compare.isChosen}
          disabled={compare.isDisabled}
          onChange={compare.onToggle}
        />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-gray-900">
          <span className="font-semibold">{title}</span>, {getExportModeLabel(item.export_mode).toLowerCase()} as{' '}
          {getOutputFormatLabel(item.output_format)}
        </p>
        {item.message && <p className="line-clamp-2 text-sm text-gray-800">{item.message}</p>}
        {item.status === 'failed' && (
          <p className="text-sm text-red-700">Failed: {item.error_message || 'the server did not say why'}</p>
        )}
        <p className="text-sm text-gray-600">
          {facts.length > 0 && `${facts.join(', ')}. `}
          <span title={new Date(item.created_at).toLocaleString()}>
            {author ? `${author}, ` : ''}
            {formatRelativeTime(item.created_at)}
          </span>
        </p>
        {splits.some(([split]) => split !== 'none') && (
          <p className="text-sm text-gray-600">
            {splits.map(([split, count]) => `${split === 'none' ? 'no split' : split} ${count.toLocaleString()}`).join(', ')}
          </p>
        )}
        {(!!resolved?.tags.length || !!resolved?.excluded_tags.length || !!resolved?.labels.length || mapping) && (
          <p className="flex flex-wrap items-center gap-1.5 text-sm text-gray-600">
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
          className="inline-block rounded text-sm font-medium text-brand-700 hover:underline"
        >
          See these images
        </Link>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {item.status === 'completed' && (
          <Button variant="outline" size="sm" onClick={onDownload} isLoading={isDownloading}>
            <Download />
            Download
          </Button>
        )}
        {isRunning && (
          <span className="flex items-center gap-2 text-sm text-gray-700">
            <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
            Building
          </span>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="hover:bg-red-50 hover:text-red-700"
          onClick={onDelete}
          aria-label={`Delete ${title}`}
          title="Delete"
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  );
}
