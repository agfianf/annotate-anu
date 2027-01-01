/** Choosing images in the gallery by drag, click and range. The selection works this way, and so does the sweep of a review. */

import { useEffect, useMemo, useRef } from 'react';
import type { SharedImage } from '@/lib/data-management-client';
import { isSelectedIn, withImages, type ImageSelectionState, type SelectionStore } from '@/lib/image-selection';
import type { TileDragOptions } from '@/hooks/useTileDrag';

export type Choosing = Pick<TileDragOptions<ImageSelectionState>, 'rangeStart' | 'idAt' | 'indexOf' | 'isSelected' | 'snapshot' | 'restore' | 'dragOver' | 'onEnd' | 'toggle'> & { store: SelectionStore };

/** `onChosen` runs once a click or a drag is over, and only when it changed something. It gets the choice before and after. */
export function useChoosing(store: SelectionStore, images: readonly SharedImage[], onChosen?: (before: ImageSelectionState, now: ImageSelectionState) => void): Choosing {
  const current = useRef({ images, onChosen });
  useEffect(() => {
    current.current = { images, onChosen };
  });
  /** The image chosen last, where the next range begins. By id, because places change with the filters. */
  const anchor = useRef<string | null>(null);
  return useMemo(() => {
    const imageAt = (index: number) => current.current.images[index];
    const settle = () => {
      const before = store.settled();
      const now = store.live();
      if (before === now) return;
      store.settle();
      current.current.onChosen?.(before, now);
    };
    const indexOf = (wanted: string) => current.current.images.findIndex(({ id }) => id === wanted);
    return {
      store,
      idAt: (index) => imageAt(index)?.id,
      indexOf,
      rangeStart: (index) => {
        const last = anchor.current === null ? -1 : indexOf(anchor.current);
        return last >= 0 ? last : index;
      },
      isSelected: (index) => !!imageAt(index) && isSelectedIn(store.live(), imageAt(index).id),
      snapshot: store.live,
      // The store knows the choice before the drag, also with what joined it since
      restore: () => store.set(store.settled(), true),
      dragOver: (_before, from, to, isChoosing) => {
        const ids = current.current.images.slice(Math.min(from, to), Math.max(from, to) + 1).map(({ id }) => id);
        store.set(withImages(store.settled(), ids, isChoosing), true);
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
