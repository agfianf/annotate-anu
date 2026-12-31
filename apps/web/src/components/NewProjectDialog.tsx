/** Creates a project, with its first labels, and opens it. */

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import { SoftTag } from '@/components/ui/SoftTag';
import { TextField } from '@/components/ui/TextField';
import { labelsApi, projectsApi } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { PRESET_COLORS } from '@/lib/colors';
import { plural } from '@/lib/format';
import { projectsQuery } from '@/lib/queries';

/** Neighbouring presets look alike, so step through them: red, green, blue, pink, ... */
const labelColor = (index: number) => PRESET_COLORS[(index * 5 + Math.floor(index / 4)) % PRESET_COLORS.length];

const parseLabels = (text: string): string[] => {
  const names = text.split(/[,\n]/).map((name) => name.trim()).filter(Boolean);
  return names.filter((name, index) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index);
};

export function NewProjectDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [labelText, setLabelText] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labels = parseLabels(labelText);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError('Give the project a name.');
      return;
    }
    setIsCreating(true);
    setError(null);
    try {
      const project = await projectsApi.create({ name: name.trim(), description: description.trim() || undefined });
      const failed: string[] = [];
      // One after another: the digit keys that choose a label follow the order in which labels were made.
      for (const [index, label] of labels.entries()) {
        await labelsApi.create(project.id, { name: label, color: labelColor(index) }).catch(() => failed.push(label));
      }
      if (failed.length > 0) {
        toast.error(`The project was created without ${plural(failed.length, 'label')}: ${failed.join(', ')}. Add them under Configuration.`);
      } else {
        toast.success('Project created');
      }
      void queryClient.invalidateQueries({ queryKey: projectsQuery().queryKey.slice(0, 1) });
      setName('');
      setDescription('');
      setLabelText('');
      onClose();
      navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(project.id) }, search: { tab: 'tasks' } });
    } catch (err) {
      setError(getApiErrorMessage(err, 'The project could not be created.'));
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="New project"
      maxWidth="lg"
      blocking={isCreating}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button type="submit" form="new-project" isLoading={isCreating}>
            Create project
          </Button>
        </>
      }
    >
      <form id="new-project" onSubmit={handleSubmit} className="-mx-6 -my-6 divide-y divide-rule [&>*]:px-6 [&>*]:py-5" noValidate>
        <div>
          <TextField id="projectName" label="Name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Street scenes" error={error ?? undefined} autoFocus />
        </div>
        <div>
          <TextField
            id="projectLabels"
            label="Labels (optional)"
            value={labelText}
            onChange={(event) => setLabelText(event.target.value)}
            placeholder="car, person, bicycle"
            hint={labels.length === 0 && 'What people will mark on the images, separated by commas. You can change names and colours later.'}
          />
          {labels.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {labels.map((label, index) => (
                <li key={label} className="flex max-w-full">
                  <SoftTag name={label} color={labelColor(index)} className="h-6 px-2 text-xs" />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <label htmlFor="projectDesc" className="mb-1.5 block text-sm font-medium text-gray-800">
            Description (optional)
          </label>
          <textarea id="projectDesc" className="field resize-none" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} />
        </div>
      </form>
    </Modal>
  );
}
