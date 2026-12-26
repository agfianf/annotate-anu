/** The exports from new to old, each with what changed since the one before it of the same kind. */

import { useMemo } from 'react';
import { ChevronRight } from '@/components/ui/icons';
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
