/** The exports from new to old, each with what changed since the one before it of the same kind. */

import { useMemo } from 'react';
import { ChevronRight } from '@/components/ui/icons';
import { computeExportDiff } from '@/lib/export-diff';
import { plural } from '@/lib/format';
import type { Export } from '@/types/export';
import { ExportRow } from './ExportRow';

interface ExportTimelineViewProps {
  exports: Export[];
  projectId: number | string;
  downloadingId: string | null;
  onCompare: (older: Export, newer: Export) => void;
  onDownload: (item: Export) => void;
  onDelete: (item: Export) => void;
}

/** "2 tags added, 500 fewer images" */
function describeChanges(older: Export, newer: Export) {
  const { tags, labels, summary, hasChanges } = computeExportDiff(older, newer);
  const listed = (diff: { added: unknown[]; removed: unknown[] }, noun: string) => [
    diff.added.length > 0 && `${plural(diff.added.length, noun)} added`,
    diff.removed.length > 0 && `${plural(diff.removed.length, noun)} removed`,
  ];
  const counted = ({ delta }: { delta: number }, noun: string) => delta !== 0 && `${Math.abs(delta).toLocaleString()} ${delta > 0 ? 'more' : 'fewer'} ${Math.abs(delta) === 1 ? noun : `${noun}s`}`;
  const changes = [...listed(tags, 'tag'), ...listed(labels, 'label'), counted(summary.imageCount, 'image'), counted(summary.annotationCount, 'annotation')].filter(Boolean);
  return changes.join(', ') || (hasChanges ? 'other settings' : 'nothing changed');
}

export function ExportTimelineView({ exports, projectId, downloadingId, onCompare, onDownload, onDelete }: ExportTimelineViewProps) {
  const rows = useMemo(() => {
    const sorted = [...exports].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return sorted.map((item, index) => ({ item, before: sorted.slice(index + 1).find(({ export_mode }) => export_mode === item.export_mode) }));
  }, [exports]);

  return (
    <ul className="divide-y divide-gray-100">
      {rows.map(({ item, before }) => (
        <ExportRow
          key={item.id}
          item={item}
          projectId={projectId}
          isDownloading={downloadingId === item.id}
          onDownload={() => onDownload(item)}
          onDelete={() => onDelete(item)}
        >
          {before && (
            <button type="button" onClick={() => onCompare(before, item)} className="flex items-center gap-1 rounded text-left text-sm font-medium text-brand-700 hover:underline">
              Since export {before.version_number || 1}: {describeChanges(before, item)}
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
        </ExportRow>
      ))}
    </ul>
  );
}
