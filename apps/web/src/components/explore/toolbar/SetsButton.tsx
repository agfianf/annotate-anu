/** Above the gallery: the temporary set that is worked on, and behind the arrow all of them. Everybody in the project has the same ones. */

import { useRef, useState } from 'react';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, ChevronDown, Edit3, Trash2 } from '@/components/ui/icons';
import { usePopover } from '@/hooks/usePopover';
import { daysLeftOf, madeBy, nameOf } from '@/lib/annotate-set';
import type { SetInfo } from '@/lib/api-client';
import { formatRelativeTime, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import { BrowserSets } from './BrowserSets';
import { useBrowserSets } from './useBrowserSets';

export function SetsButton({ set, canAnnotate }: { set: AnnotateSetActions; canAnnotate: boolean }) {
  const { isKnown, current, working, archived, open, archive, remove, refresh } = set;
  const old = useBrowserSets(set, canAnnotate);
  const group = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<SetInfo | null>(null);
  const toggle = () => {
    if (!anchor) refresh();
    setAnchor(anchor ? null : group.current);
  };
  // Without the list, sets of this browser would show a button that turns into another one under the pointer
  if (!isKnown || (working.length + archived.length + old.sets.length === 0 && !deleting)) return null;
  return (
    <span ref={group} className="relative inline-flex">
      {current ? (
        <>
          <Button variant="outline" size="sm" onClick={() => open(current)} aria-label={`Open set (${current.image_count.toLocaleString()})`} title={`Open the temporary set “${nameOf(current)}” in its own tab: ${plural(current.image_count, 'image')}, made by ${madeBy(current)}`} className="px-2.5">
            <Edit3 />
            <span className="max-[1400px]:hidden">Open set</span>
            <Count key={current.id} count={current.image_count} />
          </Button>
          <Button variant="outline" size="sm" aria-expanded={anchor !== null} aria-label="All temporary sets" title="All temporary sets" onClick={toggle} className="-ml-px w-5 px-0">
            <ChevronDown className="size-3" />
          </Button>
        </>
      ) : (
        <Button variant="outline" size="sm" aria-expanded={anchor !== null} aria-label="Archived sets" title="Temporary sets, in the archive or only in this browser" onClick={toggle} className="px-2.5">
          <Archive />
          <span className="max-[1400px]:hidden">Sets</span>
          <ChevronDown className="size-3" />
        </Button>
      )}
      {anchor && (
        <SetList
          anchor={anchor} working={working} archived={archived} old={old} onClose={() => setAnchor(null)}
          onOpen={(one) => {
            setAnchor(null);
            open(one);
          }}
          onArchive={({ id }, isArchived) => void archive(id, isArchived)}
          onDelete={(set) => {
            setAnchor(null);
            setDeleting(set);
          }}
        />
      )}
      <ConfirmationModal
        isOpen={deleting !== null} onClose={() => setDeleting(null)} isDangerous confirmText="Delete the list" title="Delete this set?"
        message={deleting && <><strong className="font-medium text-gray-900">{nameOf(deleting)}</strong>, {plural(deleting.image_count, 'image')}, made by {madeBy(deleting)}. Only this list goes, for everybody in the project. The images, their annotations and the jobs stay as they are.</>}
        onConfirm={() => { if (deleting) void remove(deleting.id); }}
      />
    </span>
  );
}

/** Lights up when it becomes another number, because the button that changed it is at the other end of the page. */
function Count({ count }: { count: number }) {
  const [first] = useState(count);
  return <span key={count} className={cn('rounded-xs px-1 tabular-nums', count !== first && 'count-changed')}>{count.toLocaleString()}</span>;
}

interface SetListProps {
  anchor: HTMLElement;
  working: readonly SetInfo[];
  archived: readonly SetInfo[];
  old: ReturnType<typeof useBrowserSets>;
  onOpen: (set: SetInfo) => void;
  onArchive: (set: SetInfo, isArchived: boolean) => void;
  onDelete: (set: SetInfo) => void;
  onClose: () => void;
}

function SetList({ anchor, working, archived, old, onOpen, onArchive, onDelete, onClose }: SetListProps) {
  const element = usePopover(onClose, anchor);
  const row = (set: SetInfo) => <SetRow key={set.id} set={set} onOpen={() => onOpen(set)} onArchive={(isArchived) => onArchive(set, isArchived)} onDelete={() => onDelete(set)} />;
  return (
    <div ref={element} role="dialog" aria-label="Temporary sets" className="absolute right-0 top-full z-40 mt-1.5 max-h-[min(32rem,calc(100vh-12rem))] w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xs border border-rule bg-white text-left shadow-xl max-sm:left-0 max-sm:right-auto">
      <div className="border-b border-rule px-4 py-3">
        <h3 className="type-name text-gray-900">Temporary sets</h3>
        <p className="text-xs text-gray-600">For everybody in this project. Annotations are saved in the jobs.</p>
      </div>
      <BrowserSets old={old} />
      {working.length > 0 ? <ul className="divide-y divide-rule">{working.map(row)}</ul> : <p className="px-4 py-3 text-sm text-gray-600">No set is open. Choose Annotate to make one.</p>}
      {archived.length > 0 && (
        <section aria-label="Archived sets">
          <h4 className="border-y border-rule bg-band px-4 py-1.5 text-xs font-medium text-gray-700">Archive, kept until somebody deletes it</h4>
          <ul className="divide-y divide-rule">{archived.map(row)}</ul>
        </section>
      )}
    </div>
  );
}

const IconAction = ({ name, isDanger, onClick, children }: { name: string; isDanger?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} aria-label={name} title={name} className={cn('grid size-8 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors [&_svg]:size-4', isDanger ? 'hover:bg-red-50 hover:text-red-700' : 'hover:bg-band hover:text-gray-900')}>
    {children}
  </button>
);

function SetRow({ set, onOpen, onArchive, onDelete }: { set: SetInfo; onOpen: () => void; onArchive: (isArchived: boolean) => void; onDelete: () => void }) {
  const name = nameOf(set);
  const isArchived = set.archived_at !== null;
  return (
    <li className="flex items-center gap-1 py-2.5 pl-4 pr-2">
      <div className="mr-2 min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-gray-900" title={name}>{name}</p>
        <p className="text-xs text-gray-600">{plural(set.image_count, 'image')}, you opened {Math.min(set.opened_count, set.image_count).toLocaleString()}</p>
        <p className="truncate text-xs text-gray-600" title={set.kept_until ? 'It goes to the archive when nobody opens it for 14 days' : undefined}>
          Made by {madeBy(set)} {formatRelativeTime(set.created_at)}{set.kept_until && `, ${plural(daysLeftOf(set.kept_until), 'day')} left`}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onOpen} aria-label={`Open ${name}`}>Open</Button>
      {set.can_manage && (
        <>
          {isArchived
            ? <IconAction name={`Bring ${name} back`} onClick={() => onArchive(false)}><ArchiveRestore /></IconAction>
            : <IconAction name={`Archive ${name}`} onClick={() => onArchive(true)}><Archive /></IconAction>}
          <IconAction name={`Delete ${name}`} isDanger onClick={onDelete}><Trash2 /></IconAction>
        </>
      )}
    </li>
  );
}
