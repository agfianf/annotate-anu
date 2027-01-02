/** Above the gallery: the temporary set that is worked on, and behind the arrow all of them. Everybody in the project has the same ones. */

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Archive, ChevronDown, Edit3 } from '@/components/ui/icons';
import { madeBy, nameOf } from '@/lib/annotate-set';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import { SetsMenu } from './SetsMenu';
import { useBrowserSets } from './useBrowserSets';

export function SetsButton({ set, canAnnotate }: { set: AnnotateSetActions; canAnnotate: boolean }) {
  const { isKnown, current, working, archived, open, refresh } = set;
  const old = useBrowserSets(set, canAnnotate);
  const group = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const toggle = () => {
    if (!anchor) refresh();
    setAnchor(anchor ? null : group.current);
  };
  // Without the list, sets of this browser would show a button that turns into another one under the pointer. An open menu stays when its last set is deleted
  if (!isKnown || (working.length + archived.length + old.sets.length === 0 && !anchor)) return null;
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
        <SetsMenu
          anchor={anchor} actions={set} old={old} onClose={() => setAnchor(null)}
          onOpen={(one) => {
            setAnchor(null);
            open(one);
          }}
        />
      )}
    </span>
  );
}

/** Lights up when it becomes another number, because the button that changed it is at the other end of the page. */
function Count({ count }: { count: number }) {
  const [first] = useState(count);
  return <span key={count} className={cn('rounded-xs px-1 tabular-nums', count !== first && 'count-changed')}>{count.toLocaleString()}</span>;
}
