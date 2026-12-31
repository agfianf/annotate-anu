/** The exports from new to old, each with what changed since the one before it of the same kind. */

import { useMemo } from 'react';
import { describeChanges, withEarlier } from '@/lib/export-diff';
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

export function ExportTimelineView({ exports, projectId, downloadingId, onCompare, onDownload, onDelete }: ExportTimelineViewProps) {
  const rows = useMemo(() => withEarlier(exports), [exports]);

  return (
    <ul aria-label="Exports">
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
            <button type="button" onClick={() => onCompare(before, item)} className="block rounded-xs text-left text-sm font-medium text-brand-700 hover:underline">
              Since export {before.version_number || 1}: {describeChanges(before, item)}
            </button>
          )}
        </ExportRow>
      ))}
    </ul>
  );
}
