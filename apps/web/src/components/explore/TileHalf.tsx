/** What shows on the half of a tile that is under the pointer: a little colour and the icon of what a press does there. */

import { cn } from '@/lib/utils';

const LOOKS = {
  /** The upper half, which selects and starts a drag. */
  select: 'top-0 tile-half-select',
  /** The upper half during a review. */
  mark: 'top-0 tile-half-mark',
  /** The lower half, which opens. */
  open: 'bottom-0 tile-half-open',
};

interface TileHalfProps {
  half: keyof typeof LOOKS;
  /** Says when it shows: `hover:opacity-100` where it lies on top itself, or `peer-hover/…:opacity-100` with the control below it as the peer. Never by state, which would draw the tile again with each step of the pointer. */
  className: string;
  title?: string;
}

/** Nothing of it is in the way during a drag, for which the gallery has `data-dragging`. */
export const TileHalf = ({ half, className, title }: TileHalfProps) => (
  <span aria-hidden="true" title={title} className={cn('absolute inset-x-0 h-1/2 tile-half group-data-dragging/gallery:hidden', LOOKS[half], className)} />
);
