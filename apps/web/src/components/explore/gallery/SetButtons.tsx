/** In the bar over the gallery: take what is selected to the annotation page, or put it with what is there already. */

import { Edit3, Loader2, Plus } from '@/components/ui/icons';
import { BarButton } from './FloatingBar';
import type { AnnotateSetActions } from './useAnnotateSet';

interface SetButtonsProps {
  set: AnnotateSetActions;
  /** Why it has to wait. */
  waitsFor?: string;
  onAdded: () => void;
}

export function SetButtons({ set: { current, busy, prepare, annotate, add }, waitsFor, onAdded }: SetButtonsProps) {
  const isBlocked = !!waitsFor || busy !== null;
  const asked = { onPointerEnter: isBlocked ? undefined : prepare, onFocus: isBlocked ? undefined : prepare, disabled: isBlocked };
  return (
    <>
      <BarButton {...asked} tone="work" onClick={() => void annotate()} title={waitsFor ?? `Open them together as a temporary set in a new tab, whatever jobs they are in${current ? `. This takes the place of the set with ${current.entries.length.toLocaleString()} images` : ''}`}>
        {busy === 'annotate' ? <Loader2 className="animate-spin" /> : <Edit3 />}Annotate
      </BarButton>
      {current && (
        <BarButton {...asked} tone="tag" onClick={() => void add().then((isDone) => isDone && onAdded())} title={waitsFor ?? `To the ${current.entries.length.toLocaleString()} that are in it: ${current.name}`}>
          {busy === 'add' ? <Loader2 className="animate-spin" /> : <Plus />}Add to the set
        </BarButton>
      )}
    </>
  );
}
