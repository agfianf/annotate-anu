/** The charts at the right of the gallery, with a handle to change their width. */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { AnalyticsPanelContainer } from '@/components/analytics';
import { PointedImageProvider } from '@/components/analytics/boards/PointedImageProvider';
import { useAnalyticsPanels } from '@/contexts/AnalyticsPanelContext';
import type { BoardProps } from '@/types/analytics';

const LEAST = 320;
/** What stays for the filters and the images. */
const GALLERY = 560;
/** A step with the arrow keys. */
const STEP = 40;
const STORAGE_KEY = 'exploreChartsWidth';

const most = () => Math.max(LEAST, window.innerWidth - GALLERY);
const within = (width: number) => Math.round(Math.max(LEAST, Math.min(most(), width)));

/** As wide as the window allows without leaving the images short of room. The charts stand in one, two or four columns, so it goes by those. */
function firstWidth(): number {
  if (window.innerWidth >= 2000) return within(1120);
  return within(window.innerWidth >= 1360 ? 600 : 380);
}

function savedWidth(): number | null {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || null;
  } catch {
    return null;
  }
}

interface AnalyticsAreaProps extends Omit<BoardProps, 'isActive'> {
  /** The images that are loaded, or those with the loaded objects, in their order. */
  imageIds: string[];
}

export function AnalyticsArea({ imageIds, ...board }: AnalyticsAreaProps) {
  const { open } = useAnalyticsPanels();
  /** Nothing until somebody moves the handle, so that the width fits the window. */
  const [chosen, setChosen] = useState(savedWidth);
  const [, setWindowWidth] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const isOpen = open.length > 0;

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isOpen]);

  if (!isOpen) return null;
  const width = chosen === null ? firstWidth() : within(chosen);

  const change = (next: number | null) => {
    setChosen(next === null ? null : within(next));
    try {
      if (next === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, String(within(next)));
    } catch {
      // It keeps the width until the page closes
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !area.current) return;
    change(area.current.getBoundingClientRect().right - event.clientX);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = { ArrowLeft: width + STEP, ArrowRight: width - STEP, Home: most(), End: LEAST }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    change(next);
  };

  return (
    // A phone has no room for charts beside the images, and no button to open them either
    <div ref={area} className="relative w-(--width) shrink-0 border-l border-rule max-sm:hidden" style={{ '--width': `${width}px` } as React.CSSProperties}>
      {/* The line between the gallery and the charts, wide enough to take hold of */}
      <div
        role="separator"
        tabIndex={0}
        aria-label="Width of the charts"
        aria-orientation="vertical"
        aria-valuemin={LEAST}
        aria-valuemax={most()}
        aria-valuenow={width}
        title="Drag to change the width, double-click to reset it"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={onPointerMove}
        onDoubleClick={() => change(null)}
        onKeyDown={onKeyDown}
        className="group absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none outline-none"
      >
        <div className="mx-auto h-full w-0.5 transition-colors group-hover:bg-brand-500 group-focus-visible:bg-brand-500 group-active:bg-brand-500" />
      </div>

      <PointedImageProvider projectId={board.projectId} imageIds={imageIds}>
        <AnalyticsPanelContainer {...board} />
      </PointedImageProvider>
    </div>
  );
}
