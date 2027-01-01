import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ColorField } from '@/components/ui/ColorField';
import { getApiErrorMessage } from '@/lib/api-error';

interface NameColorFormProps {
  /** What the name is for. Stands in the empty field too. */
  label: string;
  submitText: string;
  initialName?: string;
  initialColor: string;
  /** What is typed stays when this fails. */
  onSubmit: (name: string, color: string) => void | Promise<unknown>;
  onCancel: () => void;
}

/** The name and the colour of a tag or a tag group, in the panel itself. */
export function NameColorForm({ label, submitText, initialName = '', initialColor, onSubmit, onCancel }: NameColorFormProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (isPending || !name.trim()) return;
    setIsPending(true);
    setError('');
    try {
      await onSubmit(name.trim(), color);
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Unable to save. Your draft has been kept.'));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      // Escape closes the form or its colour picker, and not the whole panel with it
      onKeyDown={(event) => event.key === 'Escape' && event.preventDefault()}
    >
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <input
          type="text"
          aria-label={label}
          placeholder={label}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && !isPending && onCancel()}
          disabled={isPending}
          autoFocus
          className="field min-w-0"
        />
        <ColorField value={color} onChange={setColor} label="Colour" />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!name.trim()} isLoading={isPending}>
          {submitText}
        </Button>
      </div>
    </form>
  );
}
