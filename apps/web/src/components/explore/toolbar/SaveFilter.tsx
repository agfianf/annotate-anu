/** Beside the filters that are on: keeps them under a name, for everybody in the project. */

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { useAnchor } from '@/hooks/useAnchor';
import { Floating } from '@/components/ui/Floating';
import { TextField } from '@/components/ui/TextField';
import { describeError } from '@/lib/api-error';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { LONGEST_FILTER_NAME, saveFilter, savedFiltersKey } from '@/lib/saved-filters';

interface SaveFilterProps {
  projectId: string;
  filters: ImageFilterContract;
  /** Like the buttons beside it. */
  className: string;
}

export function SaveFilter({ className, ...saved }: SaveFilterProps) {
  const { button, anchor, isOpen, close, toggle } = useAnchor();
  return (
    <span className="relative inline-flex">
      <button ref={button} type="button" aria-expanded={isOpen} title="Keep these filters under a name, for everybody in this project" onClick={toggle} className={className}>
        Save filter
      </button>
      {anchor && <NameForm {...saved} anchor={anchor} onClose={close} />}
    </span>
  );
}

function NameForm({ projectId, filters, anchor, onClose }: Omit<SaveFilterProps, 'className'> & { anchor: HTMLElement; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();
  const wanted = name.trim();

  const save = async () => {
    if (!wanted || isSaving) return;
    setIsSaving(true);
    setError(undefined);
    try {
      await saveFilter(projectId, wanted, filters);
      void client.invalidateQueries({ queryKey: savedFiltersKey(projectId) });
      toast.success(`“${wanted}” is saved. To see it on the overview, choose Edit there and add the panel “A filter from Explore”.`, { duration: 8000 });
      onClose();
    } catch (reason) {
      setError(describeError(reason));
      setIsSaving(false);
    }
  };

  return (
    // While it is saved, it stays for the answer
    <Floating anchor={anchor} onClose={() => { if (!isSaving) onClose(); }} role="dialog" aria-label="Save filter" className="w-80 p-4">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Name of the filter" autoComplete="off" data-start maxLength={LONGEST_FILTER_NAME} value={name} readOnly={isSaving} error={error} hint="Everybody in this project can use it."
          onChange={({ target }) => {
            setName(target.value);
            setError(undefined);
          }}
        />
        <div className="mt-3 flex gap-2">
          <Button type="submit" size="sm" disabled={!wanted} isLoading={isSaving}>Save</Button>
          <Button type="button" size="sm" variant="outline" disabled={isSaving} onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Floating>
  );
}
