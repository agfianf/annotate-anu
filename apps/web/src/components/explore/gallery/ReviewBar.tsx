/** The sweep: mark what needs a fix, then approve the rest of what was looked at. */

import { useMemo, useSyncExternalStore } from 'react';
import { Undo, X } from '@/components/ui/icons';
import { GoodIcon } from '../explore-icons';
import { BarButton, BarKey, BarRule, FloatingBar } from './FloatingBar';
import type { Review } from './useReview';

export function ReviewBar({ review, isPending, onClose }: { review: Review; isPending: boolean; onClose: () => void }) {
  const { seen, marks, unmarked, approveRest, undo, canUndo } = review;
  const marked = useSyncExternalStore(marks.subscribe, () => marks.live().selected.size);
  const seenVersion = useSyncExternalStore(seen.subscribe, seen.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it says when to count again
  const rest = useMemo(() => unmarked().length, [seenVersion, unmarked]);

  return (
    <FloatingBar label="Review">
      <p className="mr-2 tabular-nums">
        {marked > 0 ? <><span className="font-semibold">{marked.toLocaleString()} marked</span> to fix</> : 'Drag over the images that need a fix'}
      </p>
      <BarButton onClick={undo} disabled={!canUndo} title="Take the last verdict back (Z)"><Undo />Undo<BarKey>Z</BarKey></BarButton>
      <BarRule />
      <BarButton isMain onClick={approveRest} disabled={rest === 0 || isPending} title="Marks every image you scrolled past without a mark as good. What you have not seen stays open">
        <GoodIcon />
        {marked > 0 ? `Approve the other ${rest.toLocaleString()}` : `Approve ${rest.toLocaleString()} seen`}
      </BarButton>
      <BarButton onClick={onClose} title="Leave the review (Esc)" aria-label="Leave the review"><X /></BarButton>
    </FloatingBar>
  );
}
