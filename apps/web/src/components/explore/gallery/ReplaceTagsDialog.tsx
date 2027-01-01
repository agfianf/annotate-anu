/** Asks before tags are replaced, since an image holds one tag of each tag group. */

import ConfirmationModal from '@/components/ConfirmationModal';
import { plural } from '@/lib/format';
import type { BulkTagPreviewResponse } from '@/lib/data-management-client';

interface ReplaceTagsDialogProps {
  pending: { preview: BulkTagPreviewResponse; scope?: unknown } | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ReplaceTagsDialog({ pending, onConfirm, onCancel }: ReplaceTagsDialogProps) {
  if (!pending) return null;
  const { preview, scope } = pending;
  const conflicts = Object.entries(preview.conflicts_by_label);
  return (
    <ConfirmationModal
      isOpen
      onClose={onCancel}
      onConfirm={onConfirm}
      title="Replace tags?"
      confirmText="Replace tags"
      isDangerous
      message={
        <div className="space-y-3">
          <p>
            An image can have one tag of each tag group. {plural(preview.tags_to_replace, 'tag')} on the selected images will be replaced.
          </p>
          {conflicts.length > 0 && (
            <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 px-3">
              {conflicts.map(([label, count]) => (
                <li key={label} className="flex justify-between gap-4 py-2 text-sm">
                  <span className="font-medium text-gray-900">{label}</span>
                  <span className="tabular-nums text-gray-700">{plural(count, 'image')}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-gray-600">
            {plural(preview.total_images, 'image')} will get the new tags.
            {scope ? ' This is an estimate: which images match is looked up again when the tags are added.' : ''}
          </p>
        </div>
      }
    />
  );
}
