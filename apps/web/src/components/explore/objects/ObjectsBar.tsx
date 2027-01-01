/** What can be done with the selected objects. */

import { useSyncExternalStore } from 'react';
import { plural } from '@/lib/format';
import { FloatingBar } from '../gallery/FloatingBar';
import { SetButtons } from '../gallery/SetButtons';
import { SetReport } from '../gallery/SetReport';
import type { AnnotateSetActions } from '../gallery/useAnnotateSet';
import type { ImageSelection } from '../gallery/useImageSelection';

export function ObjectsBar({ selection: { store, handleClearSelection }, isPending, set }: { selection: ImageSelection; isPending: boolean; set: AnnotateSetActions }) {
  // Counts along with a drag, while the rest of the page waits for its end
  const { selected } = useSyncExternalStore(store.subscribe, store.live);
  if (selected.size === 0) return set.report ? <SetReport set={set} /> : null;
  return (
    <FloatingBar label="Selected objects" onClose={handleClearSelection} closeLabel="Clear selection" lead={`${plural(selected.size, 'object')} selected`}>
      <SetButtons set={set} waitsFor={isPending ? 'Waiting for the new filters' : undefined} onAdded={handleClearSelection} />
    </FloatingBar>
  );
}
