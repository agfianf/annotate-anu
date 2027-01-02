/** The temporary sets of a project, the open ones and then the archive: each to open, and for who may do that, to archive and delete one, several, or the whole archive. It fills the height that it gets and scrolls in it, so it fits into a menu and into a panel. */

import { useState, type ReactNode } from 'react';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Trash2 } from '@/components/ui/icons';
import type { Sets } from '@/hooks/useSets';
import { daysLeftOf, madeBy, nameOf } from '@/lib/annotate-set';
import type { SetInfo } from '@/lib/api-client';
import { chosenOf, emptyingOf, headOf, manageable, moveOf } from '@/lib/choose-sets';
import { formatRelativeTime, plural } from '@/lib/format';
import { cn } from '@/lib/utils';

const NOT_THEIRS = 'Only who made it or a maintainer can archive or delete it';

/** `--edge` of where it stands is the room at its sides. */
interface SetListProps {
  sets: Pick<Sets, 'working' | 'archived' | 'archive' | 'remove'>;
  onOpen: (set: SetInfo) => void;
  /** Stands above the first set and scrolls with them. */
  children?: ReactNode;
}

export function SetList({ sets: { working, archived, archive, remove }, onOpen, children }: SetListProps) {
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<SetInfo[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  const all = [...working, ...archived];
  const chosen = chosenOf(all, chosenIds);
  const canChoose = manageable(all).length > 0;
  const emptying = emptyingOf(archived);
  const { sets: moving, isArchiving } = moveOf(chosen);

  const choose = (sets: readonly SetInfo[], isOn: boolean) => setChosenIds((before) => {
    const next = new Set(before);
    for (const { id } of sets) {
      if (isOn) next.add(id);
      else next.delete(id);
    }
    return next;
  });
  const move = async () => {
    setIsMoving(true);
    const stayed = new Set(await archive(moving.map(({ id }) => id), isArchiving));
    setIsMoving(false);
    // Those that failed stay chosen, to try again
    choose(chosen.filter(({ id }) => !stayed.has(id)), false);
  };

  const head = (part: SetInfo[], words: string, name: string) => {
    const { isOff, isAll, isSome } = headOf(part, chosenIds);
    if (!canChoose) return <span className="px-(--edge)">{words}, {part.length.toLocaleString()}</span>;
    return <Tick name={name} isOn={isAll} isSome={isSome} isOff={isOff} onChange={(isOn) => choose(manageable(part), isOn)}>{words}, {part.length.toLocaleString()}</Tick>;
  };
  const row = (set: SetInfo) => (
    <SetRow
      key={set.id} set={set} isChosen={set.can_manage && chosenIds.has(set.id)} onChoose={canChoose ? (isOn) => choose([set], isOn) : undefined}
      onOpen={() => onOpen(set)} onArchive={(isArchived) => void archive([set.id], isArchived)} onDelete={() => setDeleting([set])}
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col text-left">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {children}
        {working.length > 0 ? (
          <>
            <h4 className="flex h-10 items-center border-b border-rule bg-band text-xs font-medium text-gray-900">{head(working, 'Open', 'Choose all open sets')}</h4>
            <ul className="divide-y divide-rule">{working.map(row)}</ul>
          </>
        ) : <p className="px-(--edge) py-3 text-sm text-gray-600">No set is open. Choose Annotate in Explore to make one.</p>}
        {archived.length > 0 && (
          <section aria-label="Archived sets">
            <div className="flex h-10 items-center justify-between gap-3 border-y border-rule bg-band pr-(--edge)">
              <h4 className="flex items-center self-stretch text-xs font-medium text-gray-900" title="Kept until somebody deletes it">{head(archived, 'Archive', emptying && emptying.sets.length < archived.length ? 'Choose all of yours in the archive' : 'Choose the whole archive')}</h4>
              {emptying && <Button variant="link" className="h-7 px-0 text-xs text-red-700" onClick={() => setDeleting(emptying.sets)}>{emptying.words}</Button>}
            </div>
            <ul className="divide-y divide-rule">{archived.map(row)}</ul>
          </section>
        )}
      </div>
      {chosen.length > 0 && (
        <div role="group" aria-label="Chosen sets" className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-rule bg-band py-2.5 pl-(--edge) pr-3">
          <p role="status" className="mr-auto text-sm text-gray-900">{chosen.length.toLocaleString()} chosen</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={isMoving} title="Choose none" onClick={() => setChosenIds(new Set())}>Cancel</Button>
            <Button size="sm" variant="outline" isLoading={isMoving} onClick={() => void move()}>{isArchiving ? 'Archive' : 'Bring back'}{moving.length < chosen.length && ` ${moving.length.toLocaleString()}`}</Button>
            <Button size="sm" variant="destructive" disabled={isMoving} onClick={() => setDeleting(chosen)}>Delete {chosen.length.toLocaleString()}</Button>
          </div>
        </div>
      )}
      <ConfirmationModal
        isOpen={deleting.length > 0} onClose={() => setDeleting([])} isDangerous
        title={deleting.length === 1 ? 'Delete this set?' : `Delete these ${deleting.length.toLocaleString()} sets?`} confirmText={deleting.length === 1 ? 'Delete the list' : `Delete ${deleting.length.toLocaleString()} lists`}
        message={<WhatGoes sets={deleting} />}
        onConfirm={() => remove(deleting.map(({ id }) => id))}
      />
    </div>
  );
}

interface TickProps {
  name: string;
  isOn: boolean;
  /** Some of those that it stands for are chosen. */
  isSome?: boolean;
  isOff: boolean;
  onChange: (isOn: boolean) => void;
  children?: ReactNode;
}

/** A checkbox that can be pressed anywhere in the height of its row. */
const Tick = ({ name, isOn, isSome = false, isOff, onChange, children }: TickProps) => (
  <label title={isOff ? NOT_THEIRS : undefined} className={cn('flex shrink-0 items-center gap-3 self-stretch pl-(--edge) pr-3', !isOff && 'cursor-pointer')}>
    <input
      ref={(box) => { if (box) box.indeterminate = isSome; }}
      type="checkbox" aria-label={name} title={isOff ? NOT_THEIRS : undefined} checked={isOn} disabled={isOff} onChange={({ target }) => onChange(target.checked)} className="size-4 shrink-0 accent-brand-600"
    />
    {children}
  </label>
);

const IconAction = ({ name, isDanger, onClick, children }: { name: string; isDanger?: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} aria-label={name} title={name} className={cn('grid size-8 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors [&_svg]:size-4', isDanger ? 'hover:bg-red-50 hover:text-red-700' : 'hover:bg-band hover:text-gray-900')}>
    {children}
  </button>
);

interface SetRowProps {
  set: SetInfo;
  isChosen: boolean;
  /** Left out for somebody who can choose none at all. */
  onChoose?: (isOn: boolean) => void;
  onOpen: () => void;
  onArchive: (isArchived: boolean) => void;
  onDelete: () => void;
}

function SetRow({ set, isChosen, onChoose, onOpen, onArchive, onDelete }: SetRowProps) {
  const name = nameOf(set);
  return (
    <li className={cn('flex items-center pr-2', !onChoose && 'pl-(--edge)', isChosen && 'bg-brand-50')}>
      {onChoose && <Tick name={`Choose ${name}`} isOn={isChosen} isOff={!set.can_manage} onChange={onChoose} />}
      <div className="mr-3 min-w-0 flex-1 py-2.5">
        <p className="truncate text-sm font-medium text-gray-900" title={name}>{name}</p>
        <p className="text-xs text-gray-600" title={set.kept_until ? 'It goes to the archive when nobody opens it for 14 days' : undefined}>
          {plural(set.image_count, 'image')}, you opened {Math.min(set.opened_count, set.image_count).toLocaleString()}{set.kept_until && `, ${plural(daysLeftOf(set.kept_until), 'day')} left`}
        </p>
        <p className="truncate text-xs text-gray-600">Made by {madeBy(set)} {formatRelativeTime(set.created_at)}</p>
      </div>
      <Button variant="outline" size="sm" className="mr-1" onClick={onOpen} aria-label={`Open ${name}`}>Open</Button>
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

function WhatGoes({ sets }: { sets: readonly SetInfo[] }) {
  const [first] = sets;
  if (!first) return null;
  const stays = 'The images, their annotations and the jobs stay as they are.';
  if (sets.length === 1) return <><strong className="font-medium text-gray-900">{nameOf(first)}</strong>, {plural(first.image_count, 'image')}, made by {madeBy(first)}. Only this list goes, for everybody in the project. {stays}</>;
  const open = sets.filter(({ archived_at }) => archived_at === null).length;
  const others = sets.filter(({ is_mine }) => !is_mine).length;
  return (
    <>
      <p>Only these lists go, for everybody in the project. {stays}</p>
      {open > 0 && <p className="mt-2 font-medium text-gray-900">{open.toLocaleString()} of them {open === 1 ? 'is' : 'are'} not in the archive, so somebody may still work on {open === 1 ? 'it' : 'them'}.</p>}
      {others > 0 && <p className="mt-2">{others.toLocaleString()} {others === 1 ? 'was' : 'were'} made by other people.</p>}
    </>
  );
}
