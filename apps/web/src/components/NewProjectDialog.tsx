/** Creates a project, with its first labels, and opens it. */

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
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
      <form id="new-project" onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div>
          <label htmlFor="projectName" className="mb-1.5 block text-sm font-medium text-gray-800">
            Name
          </label>
          <input
            id="projectName"
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Street scenes"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'projectError' : undefined}
            autoFocus
          />
          {error && (
            <p id="projectError" role="alert" className="mt-1.5 text-sm text-red-600">
              {error}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="projectLabels" className="mb-1.5 block text-sm font-medium text-gray-800">
            Labels <span className="font-normal text-gray-500">(optional)</span>
          </label>
          <input
            id="projectLabels"
            className="field"
            value={labelText}
            onChange={(event) => setLabelText(event.target.value)}
            placeholder="car, person, bicycle"
            aria-describedby="projectLabelsHint"
          />
          {labels.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {labels.map((label, index) => (
                <li key={label} className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-0.5 text-sm text-gray-800">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: labelColor(index) }} />
                  {label}
                </li>
              ))}
            </ul>
          ) : (
            <p id="projectLabelsHint" className="mt-1.5 text-sm text-gray-600">
              What people will mark on the images, separated by commas. You can change names and colours later.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="projectDesc" className="mb-1.5 block text-sm font-medium text-gray-800">
            Description <span className="font-normal text-gray-500">(optional)</span>
          </label>
          <textarea
            id="projectDesc"
            className="field resize-none"
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </form>
    </Modal>
  );
}
