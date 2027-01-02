/** In the bar over the gallery: take what is selected to the annotation page, or put it with what is there already. */

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Edit3, ExternalLink, Loader2, Plus } from '@/components/ui/icons';
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover';
import { madeBy, MOST_IMAGES_IN_SET, nameOf } from '@/lib/annotate-set';
import type { SetInfo } from '@/lib/api-client';
import { plural } from '@/lib/format';
import { BarButton } from './FloatingBar';
import type { AnnotateSetActions } from './useAnnotateSet';

interface SetButtonsProps {
  set: AnnotateSetActions;
  /** Among many other buttons, the one that opens the set is an icon. */
  isShort?: boolean;
  /** Why it has to wait. */
  waitsFor?: string;
  onAdded: () => void;
}

export function SetButtons({ set: { current, working, busy, prepare, annotate, add, open, dismissReport }, isShort, waitsFor, onAdded }: SetButtonsProps) {
  // These buttons come with a new selection, and what was said about the last one is over
  useEffect(dismissReport, [dismissReport]);
  const isBlocked = !!waitsFor || busy !== null;
  const asked = { onPointerEnter: isBlocked ? undefined : prepare, onFocus: isBlocked ? undefined : prepare, disabled: isBlocked };
  const group = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const addTo = (setId: string) => void add(setId).then((isDone) => isDone && onAdded());
  return (
    <>
      <BarButton {...asked} tone="work" onClick={() => void annotate()} title={waitsFor ?? 'Open them together as a new temporary set in a new tab, whatever jobs they are in'}>
        {busy === 'annotate' ? <Loader2 className="animate-spin" /> : <Edit3 />}Annotate
      </BarButton>
      {current && (
        <>
          <span ref={group} className="relative inline-flex">
            <BarButton {...asked} tone="tag" onClick={() => addTo(current.id)} title={waitsFor ?? `To the temporary set “${nameOf(current)}”, made by ${madeBy(current)}, to annotate them together later`}>
              {busy === 'add' ? <Loader2 className="animate-spin" /> : <Plus />}Add to set ({current.image_count.toLocaleString()})
            </BarButton>
            {working.length > 1 && (
              <BarButton tone="tag" disabled={isBlocked} onClick={() => setAnchor(anchor ? null : group.current)} aria-label="Add to another set" title="Add to another set" className="ml-px min-w-6 px-1"><ChevronDown /></BarButton>
            )}
            {anchor && <Targets anchor={anchor} sets={working} chosen={current.id} onChoose={addTo} onClose={() => setAnchor(null)} />}
          </span>
          <BarButton onClick={() => open(current)} aria-label="Open set" title={`Open set: “${nameOf(current)}” in its own tab`}><ExternalLink />{!isShort && 'Open set'}</BarButton>
        </>
      )}
    </>
  );
}

/** Which set the selection goes to. */
function Targets({ anchor, sets, chosen, onChoose, onClose }: { anchor: HTMLElement; sets: readonly SetInfo[]; chosen: string; onChoose: (setId: string) => void; onClose: () => void }) {
  const element = usePopover(onClose, anchor);
  return (
    <div ref={element} role="menu" aria-label="Add to which set" onKeyDown={onMenuKeyDown} className="absolute bottom-full left-0 z-40 mb-2 max-h-72 w-72 overflow-y-auto rounded-xs border border-rule bg-white py-1 shadow-xl">
      {sets.map((set) => {
        const isFull = set.image_count >= MOST_IMAGES_IN_SET;
        return (
          <button
            key={set.id} type="button" role="menuitem" data-start={set.id === chosen ? '' : undefined}
            onClick={() => {
              onClose();
              onChoose(set.id);
            }}
            className="flex w-full items-baseline gap-3 px-3 py-2 text-left text-sm text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-2"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">{nameOf(set)}</span>
              {!set.is_mine && <span className="block truncate text-xs text-gray-600">Made by {madeBy(set)}</span>}
            </span>
            <span className="shrink-0 text-xs text-gray-600">{isFull ? 'Full' : plural(set.image_count, 'image')}</span>
          </button>
        );
      })}
    </div>
  );
}
