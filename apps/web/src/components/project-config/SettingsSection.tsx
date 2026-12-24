import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { projectsApi, type ProjectDetail } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { byomClient } from '@/lib/byom-client';
import { ConfigSection } from './ConfigSection';

const isSameSet = (a: string[], b: string[]) => a.length === b.length && a.every((item) => b.includes(item));
const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);

function CheckRow({ checked, onChange, children, detail }: {
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
  detail: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-gray-200 px-3 py-2.5 transition-colors hover:border-emerald-400 has-checked:border-emerald-600 has-checked:bg-emerald-50 has-disabled:cursor-not-allowed has-disabled:opacity-70">
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-4 w-4 accent-emerald-600" />
      <span>
        <span className="block text-sm font-medium text-gray-900">{children}</span>
        <span className="block text-xs text-gray-600">{detail}</span>
      </span>
    </label>
  );
}

interface SettingsSectionProps {
  project: ProjectDetail;
  canEdit: boolean;
  onChanged: () => void;
}

export function SettingsSection({ project, canEdit, onChanged }: SettingsSectionProps) {
  const queryClient = useQueryClient();
  const savedDescription = project.description ?? '';
  const savedModels = project.allowed_model_ids ?? [];
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(savedDescription);
  const [models, setModels] = useState(savedModels);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const registered = useQuery({
    queryKey: ['byom-models', 'all'],
    queryFn: () => byomClient.listModels(false).then(({ models: list }) => list),
  });

  const isChanged =
    name.trim() !== project.name || description.trim() !== savedDescription || !isSameSet(models, savedModels);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('A project needs a name.');
    setIsSaving(true);
    setError(null);
    try {
      await projectsApi.update(String(project.id), {
        name: name.trim(),
        description: description.trim(),
        allowed_model_ids: models.length > 0 ? models : null,
      });
      toast.success('Settings saved');
      onChanged();
      // The project list and the overview show the name and the description too.
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['my-work'] });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsSaving(false);
    }
  };

  const legend = 'mb-1.5 text-sm font-medium text-gray-800';
  return (
    <ConfigSection title="Settings">
      <form onSubmit={save} noValidate>
        <fieldset disabled={!canEdit} className="space-y-6 p-5">
          <div>
            <label htmlFor="project-name" className={`block ${legend}`}>
              Name
            </label>
            <input
              id="project-name"
              className="field"
              maxLength={255}
              required
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div>
            <label htmlFor="project-description" className={`block ${legend}`}>
              Description
            </label>
            <textarea
              id="project-description"
              className="field"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <fieldset>
            <legend className={legend}>Models people may use</legend>
            <p className="mb-2 text-sm text-gray-600">
              {models.length === 0 ? 'None is ticked, so every model may be used.' : 'Only the ticked models may be used.'}
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <CheckRow checked={models.includes('sam3')} onChange={() => setModels(toggled(models, 'sam3'))} detail="Built in">
                SAM3
              </CheckRow>
              {registered.data
                // A model that was switched off stays listed while the project names it, so that it can be unticked.
                ?.filter((model) => model.is_active || models.includes(model.id))
                .map((model) => (
                  <CheckRow
                    key={model.id}
                    checked={models.includes(model.id)}
                    onChange={() => setModels(toggled(models, model.id))}
                    detail={!model.is_active ? 'Switched off' : model.is_healthy ? 'Ready' : 'Does not answer'}
                  >
                    {model.name}
                  </CheckRow>
                ))}
            </div>
            {registered.isError && (
              <p className="mt-2 text-sm text-amber-800">
                Your own models could not be loaded.{' '}
                <button type="button" className="font-medium underline" onClick={() => void registered.refetch()}>
                  Try again
                </button>
              </p>
            )}
          </fieldset>
        </fieldset>
        {canEdit && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-gray-100 px-5 py-3">
            {error && (
              <p role="alert" className="mr-auto text-sm text-red-700">
                {error}
              </p>
            )}
            <Button type="submit" disabled={!isChanged} isLoading={isSaving}>
              Save settings
            </Button>
          </div>
        )}
      </form>
    </ConfigSection>
  );
}
