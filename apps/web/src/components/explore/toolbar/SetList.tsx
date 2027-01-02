/** All temporary sets of a project: how much room there is for more, one button to open each, and for who may do that, to archive them and to delete one or several. */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Trash2 } from '@/components/ui/icons';
import { usePopover } from '@/hooks/usePopover';
import { daysLeftOf, madeBy, nameOf } from '@/lib/annotate-set';
import type { SetInfo } from '@/lib/api-client';
import { formatRelativeTime, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import { BrowserSets } from './BrowserSets';
import { LimitForm, SetsRoom } from './SetsRoom';
import type { useBrowserSets } from './useBrowserSets';

interface SetListProps {
  anchor: HTMLElement;
  actions: AnnotateSetActions;
  old: ReturnType<typeof useBrowserSets>;
  onOpen: (set: SetInfo) => void;
  onDelete: (sets: SetInfo[]) => void;
  onClose: () => void;
}

const NONE: ReadonlySet<string> = new Set();

export function SetList({ anchor, actions, old, onOpen, onDelete, onClose }: SetListProps) {
  const { working, archived, limit, canChangeLimit, archive, setLimit } = actions;
  const element = usePopover(onClose, anchor);
  const [mode, setMode] = useState<'list' | 'choose' | 'limit'>('list');
  const [chosenIds, setChosenIds] = useState(NONE);
  const count = working.length + archived.length;
  const mayDelete = [...working, ...archived].filter(({ can_manage }) => can_manage);
  // Somebody else may have deleted one meanwhile
  const chosen = mayDelete.filter(({ id }) => chosenIds.has(id));
  const ofArchive = archived.filter(({ can_manage }) => can_manage);
  const isWholeArchive = ofArchive.length > 0 && ofArchive.every(({ id }) => chosenIds.has(id));
  const choose = (sets: readonly SetInfo[], isOn: boolean) => {
    const next = new Set(chosenIds);
    for (const { id } of sets) {
      if (isOn) next.add(id);
      else next.delete(id);
    }
    setChosenIds(next);
  };
  const row = (set: SetInfo) =>
    mode === 'choose'
      ? <ChooseRow key={set.id} set={set} isChosen={chosenIds.has(set.id)} onChoose={(isOn) => choose([set], isOn)} />
      : <SetRow key={set.id} set={set} onOpen={() => onOpen(set)} onArchive={(isArchived) => void archive(set.id, isArchived)} onDelete={() => onDelete([set])} />;
  return (
    <div ref={element} role="dialog" aria-label="Temporary sets" className="absolute right-0 top-full z-40 mt-1.5 flex max-h-[min(36rem,calc(100vh-12rem))] w-[26rem] max-w-[calc(100vw-2rem)] flex-col rounded-xs border border-rule bg-white text-left shadow-xl max-sm:left-0 max-sm:right-auto">
      <div className="shrink-0 border-b border-rule px-4 py-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="type-name text-gray-900">Temporary sets</h3>
            <p className="text-xs text-gray-600">For everybody in this project. Annotations are saved in the jobs.</p>
          </div>
          <SetsRoom count={count} limit={limit} />
        </div>
        {mode === 'list' && (mayDelete.length > 1 || canChangeLimit) && (
          <div className="mt-2 flex gap-4">
            {mayDelete.length > 1 && <Button variant="link" className="h-7 px-0 text-xs" onClick={() => { setChosenIds(NONE); setMode('choose'); }}>Delete several</Button>}
            {canChangeLimit && <Button variant="link" className="h-7 px-0 text-xs" onClick={() => setMode('limit')}>Change the limit</Button>}
          </div>
        )}
        {mode === 'limit' && <LimitForm count={count} limit={limit} onSave={setLimit} onClose={() => setMode('list')} />}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {mode !== 'choose' && <BrowserSets old={old} />}
        {working.length > 0 ? <ul className="divide-y divide-rule">{working.map(row)}</ul> : <p className="px-4 py-3 text-sm text-gray-600">No set is open. Choose Annotate to make one.</p>}
        {archived.length > 0 && (
          <section aria-label="Archived sets">
            <h4 className="border-y border-rule bg-band px-4 py-1.5 text-xs font-medium text-gray-700">
              {mode === 'choose' && ofArchive.length > 0
                ? <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={isWholeArchive} onChange={({ target }) => choose(ofArchive, target.checked)} className="size-4 accent-brand-600" />{ofArchive.length === archived.length ? 'The whole archive' : 'All of yours in the archive'}, {ofArchive.length.toLocaleString()}</label>
                : 'Archive, kept until somebody deletes it'}
            </h4>
            <ul className="divide-y divide-rule">{archived.map(row)}</ul>
          </section>
        )}
      </div>
      {mode === 'choose' && (
        <div className="flex shrink-0 items-center gap-2 border-t border-rule bg-band px-4 py-2.5">
          <p role="status" className="mr-auto text-sm text-gray-900">{chosen.length.toLocaleString()} chosen</p>
          <Button size="sm" variant="outline" onClick={() => setMode('list')}>Cancel</Button>
          <Button size="sm" variant="destructive" disabled={chosen.length === 0} onClick={() => onDelete(chosen)}>Delete</Button>
        </div>
      )}
    </div>
  );
}

const IconAction = ({ name, isDanger, onClick, children }: { name: string; isDanger?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} aria-label={name} title={name} className={cn('grid size-8 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors [&_svg]:size-4', isDanger ? 'hover:bg-red-50 hover:text-red-700' : 'hover:bg-band hover:text-gray-900')}>
    {children}
  </button>
);

function About({ set }: { set: SetInfo }) {
  const name = nameOf(set);
  return (
    <div className="mr-2 min-w-0 flex-1">
      <p className="truncate text-sm font-medium text-gray-900" title={name}>{name}</p>
      <p className="text-xs text-gray-600" title={set.kept_until ? 'It goes to the archive when nobody opens it for 14 days' : undefined}>
        {plural(set.image_count, 'image')}, you opened {Math.min(set.opened_count, set.image_count).toLocaleString()}{set.kept_until && `, ${plural(daysLeftOf(set.kept_until), 'day')} left`}
      </p>
      <p className="truncate text-xs text-gray-600">Made by {madeBy(set)} {formatRelativeTime(set.created_at)}</p>
    </div>
  );
}

function ChooseRow({ set, isChosen, onChoose }: { set: SetInfo; isChosen: boolean; onChoose: (isOn: boolean) => void }) {
  return (
    <li>
      <label title={set.can_manage ? undefined : 'Only who made it or a maintainer can delete it'} className={cn('flex items-center gap-3 px-4 py-2.5', set.can_manage ? 'cursor-pointer hover:bg-band' : 'opacity-60', isChosen && 'bg-brand-50 hover:bg-brand-50')}>
        <input type="checkbox" aria-label={`Choose ${nameOf(set)}`} checked={isChosen} disabled={!set.can_manage} onChange={({ target }) => onChoose(target.checked)} className="size-4 shrink-0 accent-brand-600" />
        <About set={set} />
      </label>
    </li>
  );
}

function SetRow({ set, onOpen, onArchive, onDelete }: { set: SetInfo; onOpen: () => void; onArchive: (isArchived: boolean) => void; onDelete: () => void }) {
  const name = nameOf(set);
  return (
    <li className="flex items-center gap-1 py-2.5 pl-4 pr-2">
      <About set={set} />
      <Button variant="outline" size="sm" onClick={onOpen} aria-label={`Open ${name}`}>Open</Button>
      {set.can_manage && (
        <>
          {set.archived_at !== null
            ? <IconAction name={`Bring ${name} back`} onClick={() => onArchive(false)}><ArchiveRestore /></IconAction>
            : <IconAction name={`Archive ${name}`} onClick={() => onArchive(true)}><Archive /></IconAction>}
          <IconAction name={`Delete ${name}`} isDanger onClick={onDelete}><Trash2 /></IconAction>
        </>
      )}
    </li>
  );
}
