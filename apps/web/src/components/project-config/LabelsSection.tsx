import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { ColorField } from '@/components/ui/ColorField';
import { Edit2, Palette, Plus, Trash2 } from '@/components/ui/icons';
import LabelAttributesEditor from '@/components/ui/LabelAttributesEditor';
import { EmptyState } from '@/components/ui/PageState';
import { labelsApi, type Label, type ProjectDetail } from '@/lib/api-client';
import { describeError, getApiErrorMessage } from '@/lib/api-error';
import { PRESET_COLORS } from '@/lib/colors';
import { plural } from '@/lib/format';
import { ConfigSection } from './ConfigSection';

interface LabelsSectionProps {
  project: ProjectDetail;
  canEdit: boolean;
  onChanged: () => void;
}

/** The first preset colour that no label has yet. */
const freeColor = (labels: Label[]) =>
  PRESET_COLORS.find((color) => !labels.some((label) => label.color.toLowerCase() === color)) ?? PRESET_COLORS[0];

export function LabelsSection({ project, canEdit, onChanged }: LabelsSectionProps) {
  const { labels } = project;
  const [editing, setEditing] = useState<Label | 'new' | null>(null);
  const [toDelete, setToDelete] = useState<Label | null>(null);

  const remove = async (label: Label) => {
    try {
      await labelsApi.delete(project.id, label.id);
      toast.success(`${label.name} was deleted`);
      onChanged();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The label could not be deleted'));
    }
  };

  return (
    <ConfigSection
      title="Labels"
      description="What people can mark in the images."
      action={
        canEdit &&
        editing !== 'new' &&
        labels.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setEditing('new')}>
            <Plus />
            Add label
          </Button>
        )
      }
    >
      {editing === 'new' && (
        <LabelForm
          // A new form after each label, so that several can be added in a row.
          key={labels.length}
          projectId={project.id}
          color={freeColor(labels)}
          onSaved={onChanged}
          onClose={() => setEditing(null)}
        />
      )}
      {labels.length === 0 && editing !== 'new' ? (
        <EmptyState
          icon={Palette}
          title="No labels yet"
          action={canEdit && <Button onClick={() => setEditing('new')}>Add the first label</Button>}
        >
          Annotating needs at least one label, such as “car” or “person”.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-gray-100">
          {labels.map((label) =>
            editing !== 'new' && editing?.id === label.id ? (
              <li key={label.id}>
                <LabelForm
                  projectId={project.id}
                  label={label}
                  color={label.color}
                  onSaved={() => {
                    setEditing(null);
                    onChanged();
                  }}
                  onClose={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={label.id} className="flex items-center gap-3 px-5 py-2.5">
                <span className="h-5 w-5 shrink-0 rounded border border-black/10" style={{ backgroundColor: label.color }} />
                <span className="min-w-0 truncate font-medium text-gray-900">{label.name}</span>
                {!!label.attributes_schema?.length && (
                  <span
                    className="text-sm text-gray-600"
                    title={label.attributes_schema.map((attribute) => attribute.name).join(', ')}
                  >
                    {plural(label.attributes_schema.length, 'attribute')}
                  </span>
                )}
                {canEdit && (
                  <span className="ml-auto flex shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setEditing(label)}
                      aria-label={`Edit ${label.name}`}
                      title="Edit"
                    >
                      <Edit2 />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hover:bg-red-50 hover:text-red-700"
                      onClick={() => setToDelete(label)}
                      aria-label={`Delete ${label.name}`}
                      title="Delete"
                    >
                      <Trash2 />
                    </Button>
                  </span>
                )}
              </li>
            )
          )}
        </ul>
      )}
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete the label ${toDelete?.name}?`}
        message="Every annotation with this label is deleted too, in all jobs of the project. This cannot be undone."
        confirmText="Delete label"
        isDangerous
      />
    </ConfigSection>
  );
}

interface LabelFormProps {
  projectId: number;
  /** Left out for a new label. */
  label?: Label;
  color: string;
  onSaved: () => void;
  onClose: () => void;
}

function LabelForm({ projectId, label, color: initialColor, onSaved, onClose }: LabelFormProps) {
  const [name, setName] = useState(label?.name ?? '');
  const [color, setColor] = useState(initialColor);
  const [attributes, setAttributes] = useState(label?.attributes_schema ?? []);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('Enter a name.');
    setIsSaving(true);
    setError(null);
    const values = { name: name.trim(), color, attributes_schema: attributes };
    try {
      if (label) await labelsApi.update(projectId, label.id, values);
      else await labelsApi.create(projectId, values);
      toast.success(label ? 'Label saved' : `${values.name} was added`);
      onSaved();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={save}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
      className="border-b border-gray-100 bg-gray-50 px-5 py-4"
      noValidate
    >
      <div className="flex flex-wrap items-center gap-2">
        <ColorField value={color} onChange={setColor} label={`Colour of ${name || 'the new label'}`} />
        <input
          className="field min-w-40 flex-1"
          aria-label="Label name"
          aria-invalid={error !== null}
          aria-describedby={error ? 'label-error' : undefined}
          placeholder="Label name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          autoFocus
        />
        <Button type="submit" isLoading={isSaving}>
          {label ? 'Save' : 'Add'}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          {label ? 'Cancel' : 'Done'}
        </Button>
      </div>
      {error && (
        <p id="label-error" role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <LabelAttributesEditor attributes={attributes} onChange={setAttributes} />
    </form>
  );
}
