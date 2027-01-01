/** What can be done with the selected images. */

import { useSyncExternalStore } from 'react';
import { Bot, Delete, Layers, Tag } from '@/components/ui/icons';
import type { ReviewVerdict } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { GoodIcon, NeedsFixIcon } from '../explore-icons';
import { BarButton, BarRule, FloatingBar } from './FloatingBar';
import { SetButtons } from './SetButtons';
import { SetReport } from './SetReport';
import type { AnnotateSetActions } from './useAnnotateSet';
import type { ImageSelection } from './useImageSelection';

interface SelectionBarProps {
  selection: ImageSelection;
  isFilterChangePending: boolean;
  /** Whether the selected images carry any tag that could be removed. */
  hasTags: boolean;
  onAddTags: () => void;
  onAutoTag: () => void;
  onClassify: () => void;
  onRemoveTags: () => void;
  /** Only for those who may review. */
  onVerdict?: (verdict: ReviewVerdict) => void;
  /** Only for those who may annotate. */
  set?: AnnotateSetActions;
}

export function SelectionBar({ selection, isFilterChangePending, hasTags, onAddTags, onAutoTag, onClassify, onRemoveTags, onVerdict, set }: SelectionBarProps) {
  const { store, total, handleClearSelection } = selection;
  // Counts along with a drag, while the rest of the page waits for its end
  const { mode, selected, excluded } = useSyncExternalStore(store.subscribe, store.live);
  const isMatching = mode === 'matching';
  if (!isMatching && selected.size === 0) return set?.report ? <SetReport set={set} /> : null;

  const pendingHint = isFilterChangePending ? 'Waiting for the new filters' : undefined;
  const modelHint = isMatching ? 'Works on images you pick or on the loaded ones, not on all matching images' : pendingHint;
  return (
    <FloatingBar
      label="Selected images"
      onClose={handleClearSelection}
      closeLabel="Clear selection"
      leadTitle={isMatching ? 'Which images match is looked up again when the action runs' : undefined}
      lead={isMatching
        ? `All ${Math.max(0, total - excluded.size).toLocaleString()} matching images${excluded.size > 0 ? ` except ${excluded.size.toLocaleString()}` : ''}`
        : `${plural(selected.size, 'image')} selected`}
    >
      {set && (
        <>
          <SetButtons set={set} isShort waitsFor={pendingHint} onAdded={handleClearSelection} />
          <BarRule />
        </>
      )}
      {onVerdict && (
        <>
          <BarButton tone="good" onClick={() => onVerdict('good')} disabled={isFilterChangePending} title={pendingHint ?? 'Mark as good (1)'}><GoodIcon />Good</BarButton>
          <BarButton tone="fix" onClick={() => onVerdict('needs_fix')} disabled={isFilterChangePending} title={pendingHint ?? 'Mark as needing a fix (2)'}><NeedsFixIcon />Needs a fix</BarButton>
          <BarRule />
        </>
      )}
      <BarButton tone="tag" onClick={onAddTags} disabled={isFilterChangePending} title={pendingHint}><Tag />Add tags</BarButton>
      <BarButton tone="tag" onClick={onRemoveTags} disabled={!hasTags || isFilterChangePending} title={hasTags ? pendingHint : 'The selected images carry no tags'}><Delete />Remove tags</BarButton>
      <BarRule />
      <BarButton tone="model" onClick={onAutoTag} disabled={isMatching || isFilterChangePending} title={modelHint ?? 'A model describes the images and suggests tags'}><Bot />Tag with AI</BarButton>
      <BarButton tone="model" onClick={onClassify} disabled={isMatching || isFilterChangePending} title={modelHint ?? 'A classification model picks a tag for each image'}><Layers />Classify</BarButton>
    </FloatingBar>
  );
}
