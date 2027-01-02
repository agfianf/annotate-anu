/** The menu with all temporary sets of a project: how much room there is for more, sets that are only in this browser, and the list. */

import { useState } from 'react';
import { SetList } from '@/components/sets/SetList';
import { Floating } from '@/components/ui/Floating';
import { Button } from '@/components/ui/button';
import { isDialogOpen } from '@/hooks/useDialog';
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
  const [isChangingLimit, setIsChangingLimit] = useState(false);
  const count = working.length + archived.length;
  return (
    // The question before something is deleted lies outside of this element, and goes with it
    <Floating anchor={anchor} onClose={() => { if (!isDialogOpen()) onClose(); }} align="end" most={576} role="dialog" aria-label="Temporary sets" className="w-[27.5rem] [--edge:--spacing(4)]">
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
    </Floating>
  );
}
