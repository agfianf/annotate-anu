/** The card under the pointer while it is dragged. It is moved through its element, so that nothing renders on the way. */

import type { Ref } from 'react';
import { createPortal } from 'react-dom';
import { CardFace } from './KanbanTaskCard';
import { overlayPosition } from './overlay-position';
import type { KanbanTaskWithStats } from './types';

export function DragOverlay({ ref, task, x, y }: { ref: Ref<HTMLDivElement>; task: KanbanTaskWithStats; x: number; y: number }) {
  return createPortal(
    <div ref={ref} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[9999] w-60 will-change-transform" style={{ transform: overlayPosition(x, y) }}>
      <div className="-translate-x-1/2 -translate-y-6 rotate-2 rounded-lg border border-brand-400 bg-white p-2.5 shadow-xl motion-reduce:rotate-0">
        <p className="truncate text-sm font-semibold text-gray-900">{task.name}</p>
        <CardFace task={task} />
      </div>
    </div>,
    document.body
  );
}
