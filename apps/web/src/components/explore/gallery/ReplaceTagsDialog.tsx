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
        <div className="space-y-3 text-sm">
          <p>
            An image can have one tag of each tag group. {plural(preview.tags_to_replace, 'tag')} on the selected images will be replaced.
          </p>
          {conflicts.length > 0 && (
            <ul className="divide-y divide-rule border-y border-rule">
              {conflicts.map(([label, count]) => (
                <li key={label} className="flex items-center justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-medium text-gray-900" title={label}>{label}</span>
                  <span className="type-figure shrink-0 text-gray-600">{plural(count, 'image')}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-gray-600">
            {plural(preview.total_images, 'image')} will get the new tags.
            {scope ? ' This is an estimate: which images match is looked up again when the tags are added.' : ''}
          </p>
        </div>
      }
    />
  );
}
