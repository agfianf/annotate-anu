import { useState } from 'react';
import { plural } from '@/lib/plural';
import { Button } from './button';
import { Save, Trash2 } from './icons';
import { Modal } from './Modal';

interface UnsavedChangesDialogProps {
  isOpen: boolean;
  pendingCount: number;
  onSave: () => Promise<void>;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedChangesDialog({ isOpen, pendingCount, onSave, onDiscard, onCancel }: UnsavedChangesDialogProps) {
  const [isSaving, setIsSaving] = useState(false);
  const save = async () => {
    setIsSaving(true);
    await onSave().finally(() => setIsSaving(false));
  };
  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title="Unsaved changes"
      maxWidth="md"
      blocking={isSaving}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={isSaving}>Stay on Page</Button>
          <Button variant="outline" onClick={onDiscard} disabled={isSaving} className="text-red-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800">
            <Trash2 />
            Discard Changes
          </Button>
          <Button data-autofocus onClick={() => void save()} isLoading={isSaving}>
            {!isSaving && <Save />}
            Save & Leave
          </Button>
        </>
      }
    >
      <p className="leading-relaxed text-gray-700">
        <strong className="font-semibold text-gray-900">{plural(pendingCount, 'change')}</strong> {pendingCount === 1 ? 'is' : 'are'} not stored yet. Save before leaving?
      </p>
    </Modal>
  );
}
