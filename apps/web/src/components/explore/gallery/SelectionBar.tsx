/** What can be done with the selected images. */

import type { ReactNode } from 'react';
import { Delete, Layers, Sparkles, Tag, X } from '@/components/ui/icons';
import { plural } from '@/lib/format';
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
}

function Action({ onClick, isDisabled, hint, children }: { onClick: () => void; isDisabled: boolean; hint?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      title={hint}
      className="flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary-foreground transition-[background-color,transform] duration-150 hover:bg-primary-foreground/15 active:scale-[0.98] disabled:cursor-not-allowed disabled:text-primary-foreground/50 disabled:hover:bg-transparent [&_svg]:h-4 [&_svg]:w-4"
    >
      {children}
    </button>
  );
}

export function SelectionBar({ selection, isFilterChangePending, hasTags, onAddTags, onAutoTag, onClassify, onRemoveTags }: SelectionBarProps) {
  const { selectionMode, selectedImages, excludedImageIds, selectedCount, handleClearSelection } = selection;
  const isMatching = selectionMode === 'matching';
  const pendingHint = isFilterChangePending ? 'Waiting for the new filters' : undefined;
  const modelHint = isMatching ? 'Works on images you pick or on the loaded ones, not on all matching images' : pendingHint;

  return (
    <div className="fixed bottom-4 left-1/2 z-40 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2">
      <div
        role="region"
        aria-label="Selected images"
        className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl bg-primary py-1.5 pl-4 pr-1.5 text-primary-foreground shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:slide-in-from-bottom-0"
      >
        <p className="text-sm font-medium tabular-nums" title={isMatching ? 'Which images match is looked up again when the action runs' : undefined}>
          {isMatching
            ? `All ${selectedCount.toLocaleString()} matching images${excludedImageIds.size > 0 ? ` except ${excludedImageIds.size.toLocaleString()}` : ''}`
            : `${plural(selectedImages.size, 'image')} selected`}
        </p>
        <div className="flex flex-wrap items-center justify-center">
          <Action onClick={onAddTags} isDisabled={isFilterChangePending} hint={pendingHint}>
            <Tag />
            Add tags
          </Action>
          <Action onClick={onRemoveTags} isDisabled={!hasTags || isFilterChangePending} hint={hasTags ? pendingHint : 'The selected images carry no tags'}>
            <Delete />
            Remove tags
          </Action>
          <Action onClick={onAutoTag} isDisabled={isMatching || isFilterChangePending} hint={modelHint ?? 'A model describes the images and suggests tags'}>
            <Sparkles />
            Tag with AI
          </Action>
          <Action onClick={onClassify} isDisabled={isMatching || isFilterChangePending} hint={modelHint ?? 'A classification model picks a tag for each image'}>
            <Layers />
            Classify
          </Action>
          <button
            type="button"
            onClick={handleClearSelection}
            className="ml-1 flex h-9 w-9 items-center justify-center rounded-lg text-primary-foreground transition-colors hover:bg-primary-foreground/15"
            title="Clear selection"
            aria-label="Clear selection"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
