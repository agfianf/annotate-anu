import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { ColorField } from '@/components/ui/ColorField';
import { Modal } from '@/components/ui/Modal';
import { getApiErrorMessage } from '@/lib/api-error';
import { tagsApi } from '@/lib/data-management-client';

interface CreateTagDialogProps {
  projectId: string;
  onClose: () => void;
  onCreated: () => void;
}

export function CreateTagDialog({ projectId, onClose, onCreated }: CreateTagDialogProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3b82f6');
  const { mutate, isPending, error } = useMutation({
    mutationFn: () => tagsApi.create(Number(projectId), { name: name.trim(), color }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] });
      queryClient.invalidateQueries({ queryKey: ['tag-categories', projectId] });
      toast.success(`Tag "${name.trim()}" created`);
      onCreated();
    },
  });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="New tag"
      maxWidth="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-tag" disabled={!name.trim()} isLoading={isPending}>
            Create tag
          </Button>
        </>
      }
    >
      <form
        id="new-tag"
        className="even-borders"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !isPending) mutate();
        }}
      >
        <label htmlFor="new-tag-name" className="mb-1.5 block text-sm font-medium text-gray-800">
          Name
        </label>
        <div className="flex gap-2">
          <input
            id="new-tag-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="For example blurry or night"
            className="field"
          />
          <ColorField value={color} onChange={setColor} label="Colour of the tag" />
        </div>
        {error && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {getApiErrorMessage(error, 'The tag could not be created.')}
          </p>
        )}
      </form>
    </Modal>
  );
}
