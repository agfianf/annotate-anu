/** How many of the sets that a project can have there are, and for a maintainer the field that changes how many it can have. */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ProgressRing } from '@/components/ui/ProgressRing';
import { TextField } from '@/components/ui/TextField';
import { MOST_SETS, USUAL_SETS } from '@/lib/annotate-set';
import { cn } from '@/lib/utils';

/** From here on it says so in words too. */
const ALMOST = 0.8;

export function SetsRoom({ count, limit }: { count: number; limit: number }) {
  const isFull = count >= limit;
  const isAlmostFull = !isFull && count >= limit * ALMOST;
  return (
    <div className="flex shrink-0 items-center gap-2" title="Temporary sets of this project, with those in the archive, and how many it can have">
      <ProgressRing done={count} total={limit} className={cn(isFull && 'text-red-600', isAlmostFull && 'text-amber-500')} />
      <p>
        <span className="type-figure block text-gray-900">{count.toLocaleString()} <span className="text-gray-600">/ {limit.toLocaleString()}</span></span>
        {(isFull || isAlmostFull) && <span className={cn('block text-xs font-medium', isFull ? 'text-red-700' : 'text-amber-800')}>{isFull ? 'Full' : 'Almost full'}</span>}
      </p>
    </div>
  );
}

interface LimitFormProps {
  count: number;
  limit: number;
  /** False after saying why it stayed as it was. */
  onSave: (limit: number) => Promise<boolean>;
  onClose: () => void;
}

export function LimitForm({ count, limit, onSave, onClose }: LimitFormProps) {
  const [text, setText] = useState(String(limit));
  const [isSaving, setIsSaving] = useState(false);
  const chosen = /^\d+$/.test(text.trim()) ? Number(text) : 0;
  const isOdd = chosen < 1 || chosen > MOST_SETS;
  const times = (chosen / USUAL_SETS).toLocaleString(undefined, { maximumFractionDigits: 1 });
  return (
    <form
      noValidate className="mt-3 border-t border-rule pt-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (isOdd || isSaving) return;
        setIsSaving(true);
        const isSaved = await onSave(chosen);
        setIsSaving(false);
        if (isSaved) onClose();
      }}
    >
      <TextField
        label="How many sets this project can have" inputMode="numeric" autoComplete="off" autoFocus value={text} onChange={({ target }) => setText(target.value)} className="w-28 tabular-nums"
        error={isOdd ? `Enter a number from 1 to ${MOST_SETS.toLocaleString()}.` : undefined}
        hint={`Usually ${USUAL_SETS}, and ${MOST_SETS.toLocaleString()} at most. The archive counts too.`}
      />
      <div role="status" className="text-sm">
        {!isOdd && chosen > USUAL_SETS && (
          <p className="mt-2 border-l-2 border-amber-500 pl-3 text-gray-900">
            The higher the number, the longer this list gets and the more everybody in the project has to load: with {chosen.toLocaleString()} sets {times} times as much as with {USUAL_SETS}, and again every minute while Explore is open. Old sets are also harder to find.
          </p>
        )}
        {!isOdd && chosen <= count && (
          <p className="mt-2 border-l-2 border-amber-500 pl-3 text-gray-900">
            There {count === 1 ? 'is 1 set' : `are ${count.toLocaleString()} sets`} now. None is deleted, but nobody can make a new one until there are fewer than {chosen.toLocaleString()}.
          </p>
        )}
      </div>
      <div className="mt-3 flex gap-2">
        <Button type="submit" size="sm" disabled={isOdd || chosen === limit} isLoading={isSaving}>Save</Button>
        <Button type="button" size="sm" variant="outline" disabled={isSaving} onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
