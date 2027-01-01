/** Above the gallery: the temporary set that is worked on, and behind the arrow all of them. */

import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, ChevronDown, Edit3, Trash2 } from '@/components/ui/icons';
import { usePopover } from '@/hooks/usePopover';
import { archiveSet, daysLeftOf, deleteSet, lastDayOf, MOST_SETS, nameOf, openedOf, restoreSet, type AnnotateSet } from '@/lib/annotate-set';
import { formatRelativeTime, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';

export function SetsButton({ set: { current, working, archived, open } }: { set: AnnotateSetActions }) {
  const group = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<AnnotateSet | null>(null);
  const toggle = () => setAnchor(anchor ? null : group.current);
  if (working.length + archived.length === 0 && !deleting) return null;
  return (
    <span ref={group} className="relative inline-flex">
      {current ? (
        <>
          <Button variant="outline" size="sm" onClick={() => open(current.id)} aria-label={`Open set (${current.entries.length.toLocaleString()})`} title={`Open the temporary set “${nameOf(current)}” in its own tab: ${plural(current.entries.length, 'image')}, kept for ${plural(daysLeftOf(current), 'more day')}`} className="px-2.5">
            <Edit3 />
            <span className="max-[1400px]:hidden">Open set</span>
            <Count key={current.id} count={current.entries.length} />
          </Button>
          <Button variant="outline" size="sm" aria-expanded={anchor !== null} aria-label="All temporary sets" title="All temporary sets" onClick={toggle} className="-ml-px w-5 px-0">
            <ChevronDown className="size-3" />
          </Button>
        </>
      ) : (
        <Button variant="outline" size="sm" aria-expanded={anchor !== null} aria-label="Archived sets" title="The temporary sets in the archive" onClick={toggle} className="px-2.5">
          <Archive />
          <span className="max-[1400px]:hidden">Sets</span>
          <ChevronDown className="size-3" />
        </Button>
      )}
      {anchor && (
        <SetList
          anchor={anchor} working={working} archived={archived} onClose={() => setAnchor(null)}
          onOpen={(id) => {
            setAnchor(null);
            open(id);
          }}
          onDelete={(set) => {
            setAnchor(null);
            setDeleting(set);
          }}
        />
      )}
      <ConfirmationModal
        isOpen={deleting !== null} onClose={() => setDeleting(null)} isDangerous confirmText="Delete the list" title="Delete this set?"
        message={deleting && <><strong className="font-medium text-gray-900">{nameOf(deleting)}</strong>, {plural(deleting.entries.length, 'image')}. Only this list in your browser goes. The images, their annotations and the jobs stay as they are.</>}
        onConfirm={() => { if (deleting) deleteSet(deleting.id); }}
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
  working: readonly AnnotateSet[];
  archived: readonly AnnotateSet[];
  onOpen: (setId: string) => void;
  onDelete: (set: AnnotateSet) => void;
  onClose: () => void;
}

function SetList({ anchor, working, archived, onOpen, onDelete, onClose }: SetListProps) {
  const element = usePopover(onClose, anchor);
  const row = (set: AnnotateSet) => <SetRow key={set.id} set={set} onOpen={() => onOpen(set.id)} onDelete={() => onDelete(set)} />;
  return (
    <div ref={element} role="dialog" aria-label="Temporary sets" className="absolute right-0 top-full z-40 mt-1.5 max-h-[min(32rem,calc(100vh-12rem))] w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xs border border-rule bg-white text-left shadow-xl max-sm:left-0 max-sm:right-auto">
      <div className="border-b border-rule px-4 py-3">
        <h3 className="type-name text-gray-900">Temporary sets</h3>
        <p className="text-xs text-gray-600">Only in this browser, {(working.length + archived.length).toLocaleString()} of {MOST_SETS} at most. Annotations are saved in the jobs.</p>
      </div>
      {working.length > 0 ? <ul className="divide-y divide-rule">{working.map(row)}</ul> : <p className="px-4 py-3 text-sm text-gray-600">No set is open. Choose Annotate to make one.</p>}
      {archived.length > 0 && (
        <section aria-label="Archived sets">
          <h4 className="border-y border-rule bg-band px-4 py-1.5 text-xs font-medium text-gray-700">Archive, kept until you delete it</h4>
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

/** Each of them writes a little, for which a full browser can have no room. */
function keeping(change: () => void) {
  try {
    change();
  } catch {
    toast.error('This browser has no room left to keep that. Delete a set in this list first.');
  }
}

function SetRow({ set, onOpen, onDelete }: { set: AnnotateSet; onOpen: () => void; onDelete: () => void }) {
  const name = nameOf(set);
  const isArchived = set.archivedAt !== undefined;
  const made = formatRelativeTime(new Date(set.createdAt).toISOString());
  return (
    <li className="flex items-center gap-1 py-2.5 pl-4 pr-2">
      <div className="mr-2 min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-gray-900" title={name}>{name}</p>
        <p className="text-xs text-gray-600">{plural(set.entries.length, 'image')}, {openedOf(set.id).length.toLocaleString()} opened</p>
        <p className="text-xs text-gray-600" title={isArchived ? undefined : `Until ${lastDayOf(set).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`}>
          Made {made}{isArchived ? '' : `, ${plural(daysLeftOf(set), 'day')} left`}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onOpen} aria-label={`Open ${name}`}>Open</Button>
      {isArchived
        ? <IconAction name={`Bring ${name} back for 14 days`} onClick={() => keeping(() => restoreSet(set.id))}><ArchiveRestore /></IconAction>
        : <IconAction name={`Archive ${name}`} onClick={() => keeping(() => archiveSet(set.id))}><Archive /></IconAction>}
      <IconAction name={`Delete ${name}`} isDanger onClick={onDelete}><Trash2 /></IconAction>
    </li>
  );
}
