/** Choosing images in the gallery by drag, click and range. The selection works this way, and so does the sweep of a review. */

import { useEffect, useMemo, useRef } from 'react';
import type { SharedImage } from '@/lib/data-management-client';
import { isSelectedIn, withImages, type ImageSelectionState, type SelectionStore } from '@/lib/image-selection';
import type { TileDragOptions } from '@/hooks/useTileDrag';

export type Choosing = Pick<TileDragOptions<ImageSelectionState>, 'rangeStart' | 'isSelected' | 'snapshot' | 'restore' | 'dragOver' | 'onEnd' | 'toggle'> & { store: SelectionStore };

/** `onChosen` runs once a click or a drag is over, and only when it changed something. */
export function useChoosing(store: SelectionStore, images: readonly SharedImage[], onChosen?: () => void): Choosing {
  const current = useRef({ images, onChosen });
  useEffect(() => {
    current.current = { images, onChosen };
  });
  /** The image chosen last, where the next range begins. By id, because places change with the filters. */
  const anchor = useRef<string | null>(null);
  return useMemo(() => {
    const imageAt = (index: number) => current.current.images[index];
    const settle = () => {
      if (store.settled() === store.live()) return;
      store.settle();
      current.current.onChosen?.();
    };
    return {
      store,
      rangeStart: (index) => {
        const last = anchor.current === null ? -1 : current.current.images.findIndex(({ id }) => id === anchor.current);
        return last >= 0 ? last : index;
      },
      isSelected: (index) => !!imageAt(index) && isSelectedIn(store.live(), imageAt(index).id),
      snapshot: store.live,
      restore: (before) => store.set(before, true),
      dragOver: (before, from, to, isChoosing) => {
        const ids = current.current.images.slice(Math.min(from, to), Math.max(from, to) + 1).map(({ id }) => id);
        store.set(withImages(before, ids, isChoosing), true);
      },
      onEnd: (from) => {
        if (from !== null) anchor.current = imageAt(from)?.id ?? null;
        settle();
      },
      toggle: (index) => {
        const image = imageAt(index);
        if (!image) return;
        store.set(withImages(store.live(), [image.id], !isSelectedIn(store.live(), image.id)), true);
        anchor.current = image.id;
        settle();
      },
    };
  }, [store]);
}
