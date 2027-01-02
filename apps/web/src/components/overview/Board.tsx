/** The sheet with the panels. It draws what it is given, and while it is edited it says how somebody wants it. */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { doDetailsCover } from '@/components/tasks/details-cover';
import { GripVertical, LayoutGrid } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import type { ProjectDetail } from '@/lib/api-client';
import { change, isSameBoard, move, moveInOrder, remove, rowOf, step, stepInOrder, widen } from '@/lib/board';
import type { BoardPanel } from '@/lib/overview-client';
import { sheetClass } from './OverviewSkeleton';
import { PanelFrame, type PanelAction } from './PanelFrame';
import { panelOf } from './panels';
import { usePanelDrag, type Drop } from './usePanelDrag';

interface BoardProps {
  project: ProjectDetail;
  /** Only panels this app has. */
  panels: BoardPanel[];
  isEditing: boolean;
  onEdit: (panels: BoardPanel[]) => void;
}

// Below 1024 px there is one column, like in `sheetClass`
const isStacked = doDetailsCover;
const titleOf = (id: string) => panelOf(id)?.title ?? id;
const dropped = (panels: BoardPanel[], id: string, { target, side }: Drop) =>
  isStacked() ? moveInOrder(panels, id, target, side === 'below') : move(panels, id, target, side);
const stepped = (panels: BoardPanel[], id: string, by: -1 | 1) => (isStacked() ? stepInOrder : step)(panels, id, by);

export function Board({ project, panels, isEditing, onEdit }: BoardProps) {
  const sheet = useRef<HTMLDivElement>(null);
  const [news, setNews] = useState('');
  /** The button that gets the focus again once the panels have moved. */
  const focusNext = useRef<{ id: string; action: PanelAction } | null>(null);
  const latest = useRef({ panels, onEdit });
  useLayoutEffect(() => {
    latest.current = { panels, onEdit };
    const next = focusNext.current;
    focusNext.current = null;
    const button = next && sheet.current?.querySelector<HTMLElement>(`[data-panel="${next.id}"] [data-action="${next.action}"]`);
    if (!button) return;
    button.focus({ preventScroll: true });
    button.closest('[data-panel]')!.querySelector('h2')!.scrollIntoView({ block: 'nearest' });
  }, [panels, onEdit]);

  const onAction = useCallback((id: string, action: PanelAction) => {
    const { panels: now, onEdit: edit } = latest.current;
    const index = now.findIndex((panel) => panel.id === id);
    const next = action === 'widen' ? widen(now, id) : action === 'remove' ? remove(now, id) : stepped(now, id, action === 'earlier' ? -1 : 1);
    if (isSameBoard(now, next)) return;
    // The next one takes the place of the one that is gone
    const focused = action === 'remove' ? (next[index] ?? next.at(-1))?.id : id;
    focusNext.current = focused ? { id: focused, action } : null;
    setNews(
      action === 'remove' ? `${titleOf(id)} is off the board`
        : action === 'widen' ? `${titleOf(id)} is ${next[next.findIndex((panel) => panel.id === id)].span} of 12 wide`
          : `${titleOf(id)} is ${next.findIndex((panel) => panel.id === id) + 1} of ${next.length}, ${next.find((panel) => panel.id === id)!.span} of 12 wide`
    );
    edit(next);
  }, []);
  const onChange = useCallback((id: string, to: Partial<BoardPanel>) => latest.current.onEdit(change(latest.current.panels, id, to)), []);

  const { dragged, drop, onPointerDown, nameRef } = usePanelDrag({
    isStacked,
    doesMove: (id, to) => !isSameBoard(panels, dropped(panels, id, to)),
    onDrop: (id, to) => {
      const next = dropped(panels, id, to);
      setNews(`${titleOf(id)} is ${next.findIndex((panel) => panel.id === id) + 1} of ${next.length}`);
      onEdit(next);
    },
  });
  // A row of its own goes over or under the whole row
  const marked = useMemo(() => (!drop ? [] : isStacked() || drop.side === 'left' || drop.side === 'right' ? [drop.target] : rowOf(panels, drop.target)), [drop, panels]);
  const end = panels.at(-1)?.id;

  return (
    <div ref={sheet} className={sheetClass}>
      {panels.map((panel, index) => {
        const kind = panelOf(panel.id);
        return (
          kind && (
            <PanelFrame
              key={panel.id}
              kind={kind}
              panel={panel}
              project={project}
              isEditing={isEditing}
              isLifted={dragged === panel.id}
              marker={drop && marked.includes(panel.id) ? drop.side : null}
              canGoEarlier={isEditing && (index > 0 || !isSameBoard(panels, stepped(panels, panel.id, -1)))}
              canGoLater={isEditing && (index < panels.length - 1 || !isSameBoard(panels, stepped(panels, panel.id, 1)))}
              onAction={onAction}
              onChange={onChange}
              onPointerDown={onPointerDown}
            />
          )
        );
      })}
      {panels.length === 0 && !isEditing && (
        <div className="bg-white lg:col-span-12">
          <EmptyState icon={LayoutGrid} title="There is nothing on your board">
            Choose Edit to put panels on it.
          </EmptyState>
        </div>
      )}
      {isEditing && (
        <div data-panel={end} data-end className="bg-white p-2.5 lg:col-span-12">
          <p className="grid min-h-[84px] place-items-center border-2 border-dashed border-brand-500 bg-brand-50 px-4 text-center text-sm font-medium text-brand-700">
            {end ? 'Drop a panel here, or add one from the list' : 'Add a panel from the list'}
          </p>
        </div>
      )}
      {dragged &&
        createPortal(
          <span ref={nameRef} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-50 flex h-10 items-center gap-2 border border-brand-500 bg-white px-3 shadow-lg will-change-transform">
            <GripVertical className="size-4 text-gray-500" />
            <span className="type-column text-gray-900">{titleOf(dragged)}</span>
          </span>,
          document.body
        )}
      <p role="status" className="sr-only">
        {isEditing && news}
      </p>
    </div>
  );
}
