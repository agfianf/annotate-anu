/** What can be done with the selected images. */

import { useSyncExternalStore } from 'react';
import { Bot, Delete, Layers, Tag, X } from '@/components/ui/icons';
import type { ReviewVerdict } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { GoodIcon, NeedsFixIcon } from '../explore-icons';
import { BarButton, BarRule, FloatingBar } from './FloatingBar';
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
}

export function SelectionBar({ selection, isFilterChangePending, hasTags, onAddTags, onAutoTag, onClassify, onRemoveTags, onVerdict }: SelectionBarProps) {
  const { store, total, handleClearSelection } = selection;
  // Counts along with a drag, while the rest of the page waits for its end
  const { mode, selected, excluded } = useSyncExternalStore(store.subscribe, store.live);
  const isMatching = mode === 'matching';
  if (!isMatching && selected.size === 0) return null;

  const pendingHint = isFilterChangePending ? 'Waiting for the new filters' : undefined;
  const modelHint = isMatching ? 'Works on images you pick or on the loaded ones, not on all matching images' : pendingHint;
  return (
    <FloatingBar label="Selected images">
      <p className="mr-2 font-semibold tabular-nums" title={isMatching ? 'Which images match is looked up again when the action runs' : undefined}>
        {isMatching
          ? `All ${Math.max(0, total - excluded.size).toLocaleString()} matching images${excluded.size > 0 ? ` except ${excluded.size.toLocaleString()}` : ''}`
          : `${plural(selected.size, 'image')} selected`}
      </p>
      {onVerdict && (
        <>
          <BarButton onClick={() => onVerdict('good')} disabled={isFilterChangePending} title={pendingHint ?? 'Mark as good (1)'}><GoodIcon />Good</BarButton>
          <BarButton onClick={() => onVerdict('needs_fix')} disabled={isFilterChangePending} title={pendingHint ?? 'Mark as needing a fix (2)'}><NeedsFixIcon />Needs a fix</BarButton>
          <BarRule />
        </>
      )}
      <BarButton onClick={onAddTags} disabled={isFilterChangePending} title={pendingHint}><Tag />Add tags</BarButton>
      <BarButton onClick={onRemoveTags} disabled={!hasTags || isFilterChangePending} title={hasTags ? pendingHint : 'The selected images carry no tags'}><Delete />Remove tags</BarButton>
      <BarRule />
      <BarButton onClick={onAutoTag} disabled={isMatching || isFilterChangePending} title={modelHint ?? 'A model describes the images and suggests tags'}><Bot />Tag with AI</BarButton>
      <BarButton onClick={onClassify} disabled={isMatching || isFilterChangePending} title={modelHint ?? 'A classification model picks a tag for each image'}><Layers />Classify</BarButton>
      <BarButton onClick={handleClearSelection} title="Clear selection (Esc)" aria-label="Clear selection"><X /></BarButton>
    </FloatingBar>
  );
}
