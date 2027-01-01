import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { getApiErrorMessage } from '@/lib/api-error';
import { SidebarConfirmDialog } from './SidebarConfirmDialog';

interface DeleteDialogProps {
  title: string;
  /** What is lost. */
  children: ReactNode;
  error: unknown;
  isPending: boolean;
  onDelete: () => void;
  onClose: () => void;
}

export function DeleteDialog({ title, children, error, isPending, onDelete, onClose }: DeleteDialogProps) {
  return (
    <SidebarConfirmDialog title={title} pending={isPending} onClose={onClose}>
      <div className="space-y-3 px-6 py-5 text-sm text-gray-700">
        {children}
        {error != null && (
          <p role="alert" className="text-red-700">
            {getApiErrorMessage(error, 'It could not be deleted.')}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-3 border-t border-rule bg-band px-6 py-3">
        <Button variant="outline" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button variant="destructive" onClick={onDelete} isLoading={isPending}>
          Delete
        </Button>
      </div>
    </SidebarConfirmDialog>
  );
}
