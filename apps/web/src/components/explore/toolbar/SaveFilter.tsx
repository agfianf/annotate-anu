/** Beside the filters that are on: keeps them under a name, for everybody in the project. */

import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/TextField';
import { usePopover } from '@/hooks/usePopover';
import { describeError } from '@/lib/api-error';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { LONGEST_FILTER_NAME, saveFilter, savedFiltersKey } from '@/lib/saved-filters';

/** Of the popover, and what stays free beside it. */
const WIDTH = 320;
const MARGIN = 16;

interface SaveFilterProps {
  projectId: string;
  filters: ImageFilterContract;
  /** Like the buttons beside it. */
  className: string;
}

export function SaveFilter({ className, ...saved }: SaveFilterProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <span className="relative inline-flex">
      <button ref={button} type="button" aria-expanded={anchor !== null} title="Keep these filters under a name, for everybody in this project" onClick={() => setAnchor(anchor ? null : button.current)} className={className}>
        Save filter
      </button>
      {anchor && <NameForm {...saved} anchor={anchor} onClose={() => setAnchor(null)} />}
    </span>
  );
}

function NameForm({ projectId, filters, anchor, onClose }: Omit<SaveFilterProps, 'className'> & { anchor: HTMLElement; onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();
  // While it is saved, it stays for the answer
  const element = usePopover(() => { if (!isSaving) onClose(); }, anchor);
  // The button wraps with the filters and can be at the right edge of the window
  const [left] = useState(() => Math.min(0, window.innerWidth - MARGIN - WIDTH - anchor.getBoundingClientRect().left));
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
    <div ref={element} role="dialog" aria-label="Save filter" style={{ left, width: WIDTH }} className="absolute top-full z-40 mt-1.5 rounded-xs border border-rule bg-white p-4 text-left shadow-xl">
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
    </div>
  );
}
