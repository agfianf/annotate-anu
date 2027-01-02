/** One panel on the sheet: the strip with its name, and its body. While the board is edited the strip carries what can be done with it, and the body rests. */

import { CatchBoundary } from '@tanstack/react-router';
import { motion } from 'framer-motion';
import { memo, Suspense, type CSSProperties, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight, GripVertical, X } from '@/components/ui/icons';
import { ErrorState } from '@/components/ui/PageState';
import { PanelStrip } from '@/components/ui/Panel';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { ProjectDetail } from '@/lib/api-client';
import type { Side } from '@/lib/board';
import { ANIMATION_TIMINGS, EASINGS } from '@/lib/motion-config';
import type { BoardPanel } from '@/lib/overview-client';
import { cn } from '@/lib/utils';
import type { PanelKind } from './panel';
import { heightOf } from './usual';

export type PanelAction = 'earlier' | 'later' | 'widen' | 'remove';

interface PanelFrameProps {
  kind: PanelKind;
  panel: BoardPanel;
  project: ProjectDetail;
  isEditing: boolean;
  /** It is being dragged. */
  isLifted: boolean;
  /** The side a dragged panel would go to. */
  marker: Side | null;
  canGoEarlier: boolean;
  canGoLater: boolean;
  onAction: (id: string, action: PanelAction) => void;
  onChange: (id: string, to: Partial<BoardPanel>) => void;
  onPointerDown: (id: string, event: PointerEvent) => void;
}

/** One that fails or still loads leaves the others alone. Arranging the board does not draw the bodies again. */
const PanelBody = memo(function PanelBody({ kind, panel, project }: Pick<PanelFrameProps, 'kind' | 'panel' | 'project'>) {
  const { Body, title } = kind;
  return (
    <CatchBoundary
      getResetKey={() => panel.id}
      errorComponent={({ error, reset }) => (
        <ErrorState
          title={`${title} could not be shown`}
          error={error}
          onRetry={() => {
            (Body as { forget?: () => void }).forget?.();
            reset();
          }}
          className="py-8"
        />
      )}
    >
      <Suspense
        fallback={
          <div role="status" aria-label={`Loading ${title}`} style={{ height: heightOf(panel.id) }} className="p-4 sm:px-6 sm:py-5">
            <div className="skeleton h-5 w-64 max-w-full" />
          </div>
        }
      >
        <Body project={project} panel={panel} />
      </Suspense>
    </CatchBoundary>
  );
});

const PanelEnd = memo(function PanelEnd({ kind: { End }, panel, project }: Pick<PanelFrameProps, 'kind' | 'panel' | 'project'>) {
  if (!End) return null;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-4 text-sm font-medium text-brand-700">
      <CatchBoundary getResetKey={() => panel.id} errorComponent={() => null}>
        <Suspense fallback={null}>
          <End project={project} panel={panel} />
        </Suspense>
      </CatchBoundary>
    </div>
  );
});

const MARKERS: Record<Side, string> = {
  left: 'inset-y-0 -left-0.5 w-1',
  right: 'inset-y-0 -right-0.5 w-1',
  above: 'inset-x-0 -top-0.5 h-1',
  below: 'inset-x-0 -bottom-0.5 h-1',
};

const stripButton = 'size-8 shrink-0 text-gray-600 aria-disabled:cursor-default aria-disabled:opacity-40';

export const PanelFrame = memo(function PanelFrame({ kind, panel, project, isEditing, isLifted, marker, canGoEarlier, canGoLater, onAction, onChange, onPointerDown }: PanelFrameProps) {
  const isStill = useReducedMotion();
  const { id, title, Setting } = kind;
  const headingId = `panel-${id}`;
  return (
    <motion.section
      aria-labelledby={headingId}
      data-panel={id}
      // While it is edited, a panel glides to its new place
      layout={isEditing && !isStill ? 'position' : false}
      initial={isEditing && !isStill ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: ANIMATION_TIMINGS.quick, ease: EASINGS.easeOut }}
      style={{ '--span': panel.span } as CSSProperties}
      className={cn('@container relative flex min-w-0 scroll-mt-[69px] flex-col bg-white lg:[grid-column:span_var(--span)]', isEditing && 'group/panel')}
    >
      <PanelStrip
        className={cn(isEditing && 'cursor-grab touch-none select-none gap-2 pl-2 pr-1 sm:pl-3 sm:pr-2')}
        {...(isEditing && { onPointerDown: (event: PointerEvent) => onPointerDown(id, event) })}
      >
        {isEditing && <GripVertical className="size-4 shrink-0 text-gray-500" />}
        <h2 id={headingId} className="type-column truncate text-gray-600">
          {title}
        </h2>
        {isEditing ? (
          <div className="ml-auto flex shrink-0 items-center">
            {/* Not disabled at the ends: the button would lose the focus of who steps along with the keyboard */}
            <Button variant="ghost" size="icon" className={stripButton} data-action="earlier" aria-disabled={!canGoEarlier} aria-label={`Move ${title} earlier`} title="Move earlier" onClick={() => onAction(id, 'earlier')}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon" className={stripButton} data-action="later" aria-disabled={!canGoLater} aria-label={`Move ${title} later`} title="Move later" onClick={() => onAction(id, 'later')}>
              <ChevronRight />
            </Button>
            <Button variant="ghost" size="icon" className={cn(stripButton, 'type-figure w-12 max-lg:hidden')} data-action="widen" aria-label={`Width of ${title}, ${panel.span} of 12`} title="Change the width" onClick={() => onAction(id, 'widen')}>
              {panel.span}/12
            </Button>
            <Button variant="ghost" size="icon" className={stripButton} data-action="remove" aria-label={`Take ${title} off`} title="Take it off" onClick={() => onAction(id, 'remove')}>
              <X />
            </Button>
          </div>
        ) : (
          <PanelEnd kind={kind} panel={panel} project={project} />
        )}
      </PanelStrip>
      {isEditing && Setting && <Setting project={project} panel={panel} onChange={(to) => onChange(id, to)} />}
      <div inert={isEditing} className={cn('flex min-w-0 flex-1 flex-col *:min-w-0 *:w-full', isLifted && 'opacity-40')}>
        <PanelBody kind={kind} panel={panel} project={project} />
      </div>
      {isEditing && <span aria-hidden="true" className="pointer-events-none absolute inset-[3px] border border-dashed border-transparent group-hover/panel:border-brand-500" />}
      {marker && <span aria-hidden="true" data-marker={marker} className={cn('pointer-events-none absolute z-10 bg-brand-500', MARKERS[marker])} />}
    </motion.section>
  );
});
