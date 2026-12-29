/** The tasks as a board: one column per split, and a card moves to another split when it is dragged there. */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { DragOverlay } from './DragOverlay';
import { KanbanColumn } from './KanbanColumn';
import { overlayPosition } from './overlay-position';
import { COLUMN_CONFIGS, SPLIT_ORDER, type KanbanBoardProps, type KanbanTaskWithStats } from './types';
import { useKanbanStats } from './useKanbanStats';

/** A pointer that moves less than this has clicked. */
const DRAG_DISTANCE = 5;

type ColumnKey = keyof typeof COLUMN_CONFIGS;

export function KanbanBoard({ tasks, sort, onCreateTask, ...column }: KanbanBoardProps) {
  const { onSplitChange } = column;
  const columns = useKanbanStats(tasks, sort);
  const board = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<{ task: KanbanTaskWithStats; x: number; y: number } | null>(null);
  const [over, setOver] = useState<ColumnKey | null>(null);
  const stop = useRef<(() => void) | null>(null);
  /** The click that ends a drag means nothing. Kept until the next press, because Escape ends a drag before the button is up. */
  const hasDragged = useRef(false);

  useEffect(() => () => stop.current?.(), []);

  const grab = useCallback(
    (event: ReactPointerEvent<HTMLElement>, task: KanbanTaskWithStats) => {
      const target = event.target as HTMLElement;
      if (event.button !== 0 || !event.currentTarget.contains(target) || target.closest('a:not([data-task]), button')) return;
      if (event.pointerType !== 'mouse' && !target.closest('[data-grip]')) return;

      stop.current?.();
      const listening = new AbortController();
      const { clientX: startX, clientY: startY, pointerId } = event;
      let isDragging = false;

      const contains = (element: Element, x: number, y: number) => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return x >= left && x <= right && y >= top && y <= bottom;
      };
      // Columns that do not fit go on behind the details, where nothing may be dropped.
      const columnAt = (x: number, y: number) => {
        if (!board.current || !contains(board.current, x, y)) return undefined;
        return [...board.current.children].find((column) => contains(column, x, y)) as HTMLElement | undefined;
      };

      const end = () => {
        listening.abort();
        stop.current = null;
        if (!isDragging) return;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        setDragged(null);
        setOver(null);
      };
      stop.current = end;

      const on = <Type extends keyof WindowEventMap>(type: Type, act: (event: WindowEventMap[Type]) => void) =>
        window.addEventListener(type, act, { signal: listening.signal, capture: true });

      on('pointermove', (move) => {
        if (move.pointerId !== pointerId) return;
        if (!isDragging) {
          if (Math.hypot(move.clientX - startX, move.clientY - startY) < DRAG_DISTANCE) return;
          isDragging = hasDragged.current = true;
          document.body.style.cursor = 'grabbing';
          document.body.style.userSelect = 'none';
          setDragged({ task, x: move.clientX, y: move.clientY });
        }
        if (overlay.current) overlay.current.style.transform = overlayPosition(move.clientX, move.clientY);
        setOver((columnAt(move.clientX, move.clientY)?.dataset.split as ColumnKey) ?? null);
      });
      on('pointerup', (up) => {
        if (up.pointerId !== pointerId) return;
        const key = isDragging ? (columnAt(up.clientX, up.clientY)?.dataset.split as ColumnKey | undefined) : undefined;
        end();
        if (key && COLUMN_CONFIGS[key].key !== task.split) void onSplitChange(task.id, COLUMN_CONFIGS[key].key);
      });
      on('pointercancel', end);
      on('keydown', (down) => {
        if (!isDragging || down.key !== 'Escape') return;
        // Only the drag ends, the details stay open.
        down.preventDefault();
        down.stopPropagation();
        end();
      });
    },
    [onSplitChange]
  );

  return (
    <>
      <div
        ref={board}
        onPointerDownCapture={() => {
          hasDragged.current = false;
        }}
        // A click from the keyboard has no press before it, and no detail.
        onClickCapture={(event) => {
          if (!hasDragged.current || event.detail === 0) return;
          // Or the browser follows the link that covers the card
          event.preventDefault();
          event.stopPropagation();
        }}
        className="grid min-h-[28rem] snap-x auto-cols-[minmax(14rem,1fr)] grid-flow-col overflow-x-auto max-sm:auto-cols-[80vw] lg:h-full"
      >
        {SPLIT_ORDER.map((split) => {
          const key = split ?? 'null';
          return (
            <KanbanColumn
              key={key}
              {...column}
              config={COLUMN_CONFIGS[key]}
              tasks={columns[key]}
              draggedId={dragged?.task.id ?? null}
              isOver={over === key && dragged?.task.split !== split}
              onGrab={grab}
              onCreateTask={onCreateTask}
            />
          );
        })}
      </div>
      {dragged && <DragOverlay ref={overlay} {...dragged} />}
    </>
  );
}
