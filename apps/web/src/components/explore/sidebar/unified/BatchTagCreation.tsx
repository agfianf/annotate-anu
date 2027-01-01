import { useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ColorField } from '@/components/ui/ColorField';
import { Plus, Trash2 } from '@/components/ui/icons';
import { plural } from '@/lib/format';

interface TagInput {
  id: number;
  name: string;
  color: string;
}

interface BatchTagCreationProps {
  /** The colour that new tags start with. */
  categoryColor: string;
  /** Gives back the tags that could not be created. */
  onSubmit: (tags: Array<{ name: string; color: string }>) => Promise<Array<{ name: string; color: string }>>;
  onCancel: () => void;
}

let nextId = 0;
const emptyRow = (color: string): TagInput => ({ id: nextId++, name: '', color });

export function BatchTagCreation({ categoryColor, onSubmit, onCancel }: BatchTagCreationProps) {
  const [rows, setRows] = useState(() => [emptyRow(categoryColor), emptyRow(categoryColor), emptyRow(categoryColor)]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const change = (id: number, changes: Partial<TagInput>) => setRows((previous) => previous.map((row) => (row.id === id ? { ...row, ...changes } : row)));
  const named = rows.filter(({ name }) => name.trim()).map(({ name, color }) => ({ name: name.trim(), color }));

  const submit = async () => {
    if (isSubmitting || named.length === 0) return;
    setIsSubmitting(true);
    try {
      const failed = await onSubmit(named);
      if (failed.length) {
        setRows(failed.map((tag) => ({ ...emptyRow(tag.color), name: tag.name })));
        setError(`${plural(failed.length, 'tag')} could not be created. Only failed rows remain; correct them and retry.`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to create tags.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    if (event.key === 'Enter') submit();
    else onCancel();
  };

  return (
    // Escape closes the form or a colour picker, and not the whole panel with it
    <fieldset disabled={isSubmitting} onKeyDown={(event) => event.key === 'Escape' && event.preventDefault()} className="min-w-0 space-y-2">
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      {rows.map(({ id, name, color }, index) => (
        <div key={id} className="flex items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(event) => change(id, { name: event.target.value })}
            onKeyDown={onKeyDown}
            aria-label={`Name of tag ${index + 1}`}
            placeholder={`Tag ${index + 1} name...`}
            className="field h-10 min-w-0"
            autoFocus={index === 0}
          />
          <ColorField value={color} onChange={(next) => change(id, { color: next })} label={`Colour of tag ${index + 1}`} />
          <button
            type="button"
            onClick={() => setRows((previous) => previous.filter((row) => row.id !== id))}
            disabled={rows.length <= 1}
            className="grid size-6 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors enabled:hover:bg-red-50 enabled:hover:text-red-700 disabled:opacity-40"
            aria-label={`Remove row ${index + 1}`}
            title="Remove row"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}

      <Button type="button" variant="ghost" size="sm" onClick={() => setRows((previous) => [...previous, emptyRow(categoryColor)])} className="-ml-3 text-brand-700">
        <Plus />
        Add another tag
      </Button>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" onClick={submit} disabled={named.length === 0} isLoading={isSubmitting}>
          Create {named.length} {named.length === 1 ? 'Tag' : 'Tags'}
        </Button>
      </div>
    </fieldset>
  );
}
