/** The menu with all temporary sets of a project: how much room there is for more, sets that are only in this browser, and the list. */

import { useState } from 'react';
import { SetList } from '@/components/sets/SetList';
import { Button } from '@/components/ui/button';
import { isDialogOpen } from '@/hooks/useDialog';
import { usePopover } from '@/hooks/usePopover';
import type { SetInfo } from '@/lib/api-client';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import { BrowserSets } from './BrowserSets';
import { LimitForm, SetsRoom } from './SetsRoom';
import type { useBrowserSets } from './useBrowserSets';

interface SetsMenuProps {
  anchor: HTMLElement;
  actions: AnnotateSetActions;
  old: ReturnType<typeof useBrowserSets>;
  onOpen: (set: SetInfo) => void;
  onClose: () => void;
}

export function SetsMenu({ anchor, actions, old, onOpen, onClose }: SetsMenuProps) {
  const { working, archived, limit, canChangeLimit, setLimit } = actions;
  // The question before something is deleted lies outside of this element, and goes with it
  const element = usePopover(() => { if (!isDialogOpen()) onClose(); }, anchor);
  const [isChangingLimit, setIsChangingLimit] = useState(false);
  const count = working.length + archived.length;
  return (
    <div ref={element} role="dialog" aria-label="Temporary sets" className="absolute right-0 top-full z-40 mt-1.5 flex max-h-[min(36rem,calc(100vh-12rem))] w-[27.5rem] max-w-[calc(100vw-2rem)] flex-col rounded-xs border border-rule bg-white text-left shadow-xl max-sm:left-0 max-sm:right-auto [--edge:--spacing(4)]">
      <div className="shrink-0 border-b border-rule px-4 py-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="type-name text-gray-900">Temporary sets</h3>
            <p className="text-xs text-gray-600">For everybody in this project. Annotations are saved in the jobs.</p>
          </div>
          <SetsRoom count={count} limit={limit} />
        </div>
        {canChangeLimit && !isChangingLimit && <Button variant="link" className="mt-1 h-7 px-0 text-xs" onClick={() => setIsChangingLimit(true)}>Change the limit</Button>}
        {isChangingLimit && <LimitForm count={count} limit={limit} onSave={setLimit} onClose={() => setIsChangingLimit(false)} />}
      </div>
      <SetList sets={actions} onOpen={onOpen}><BrowserSets old={old} /></SetList>
    </div>
  );
}
