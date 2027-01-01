/** The image as large as it fits, with what is drawn on it. The wheel zooms, and then a drag moves the picture. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { ImageOff, Maximize2, RefreshCw, ZoomIn, ZoomOut } from '@/components/ui/icons';
import { getBestCachedThumbnail, useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import type { AnnotationDisplayState } from '@/hooks/useExploreVisibility';
import { getAbsoluteThumbnailUrl, type SharedImage } from '@/lib/data-management-client';
import { shapeAt, type DrawnShape } from '@/lib/drawn-shapes';
import { aspectRatioOf } from '@/lib/justified-layout';
import { isTyping } from '@/lib/shortcuts';
import { originalUrlFor, thumbnailUrlFor } from '@/lib/thumbnail-tier';
import { cn } from '@/lib/utils';
import { FITTED, fittedSize, kept, zoomedAt, type ZoomView } from '@/lib/zoom';
import { AnnotationOverlay } from '../AnnotationOverlay';

/** The longest side of the largest thumbnail. */
const PREVIEW_PX = 1024;
/** With a double click. */
const CLOSE_UP = 3;

function failureOf(error: Error | null): string {
  const status = Number(/(\d{3})\s*$/.exec(error?.message ?? '')?.[1]);
  if (status === 401 || status === 403) return 'You may have been signed out. Sign in again, then retry.';
  if (status === 404) return 'The file is no longer where it was registered.';
  if (status >= 500) return 'The server could not read it. This is usually over soon.';
  return 'Check your connection, then retry.';
}

const Note = ({ children }: { children: string }) => <span className="rounded-xs bg-chip/90 px-2 py-0.5 text-xs text-white">{children}</span>;

interface StageProps {
  image: SharedImage;
  shapes: readonly DrawnShape[];
  display: AnnotationDisplayState;
  onlyLabel: string | null;
  /** The object one came for. */
  marked?: DrawnShape | null;
}

/** Give it the id of the image as its `key`: every image starts fitted. */
export function Stage({ image, shapes, display, onlyLabel, marked }: StageProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<ZoomView>(FITTED);
  const [attempt, setAttempt] = useState(0);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [pointed, setPointed] = useState<DrawnShape | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const isSmallerCopy = Math.max(image.width ?? 0, image.height ?? 0) > PREVIEW_PX;
  const again = (url: string | null) => (url && attempt > 0 ? `${url}&retry=${attempt}` : url);
  const preview = useAuthenticatedImage(again(thumbnailUrlFor(image, '4x')));
  // Only a close look needs the whole file, which can be many times as large
  const [wantsOriginal, setWantsOriginal] = useState(false);
  if (view.zoom > 1 && isSmallerCopy && !wantsOriginal) setWantsOriginal(true);
  const original = useAuthenticatedImage(wantsOriginal ? originalUrlFor(image) : null);
  const url = original.blobUrl ?? preview.blobUrl ?? getBestCachedThumbnail(getAbsoluteThumbnailUrl(image.thumbnail_url));

  useLayoutEffect(() => {
    const element = frameRef.current!;
    const measure = () => setFrame({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The size in the database can be from before a camera's turn was applied, and the picture itself knows better
  const ratio = natural ? natural.width / natural.height : aspectRatioOf(image);
  const fitted = useMemo(() => fittedSize(frame, ratio), [frame, ratio]);
  const { zoom, x, y } = useMemo(() => kept(view, frame, fitted), [view, frame, fitted]);
  const width = Math.round(fitted.width * zoom);
  const height = Math.round(fitted.height * zoom);

  const zoomTo = useRef<(change: (zoom: number) => number, clientX?: number, clientY?: number) => void>(() => {});
  useEffect(() => {
    zoomTo.current = (change, clientX, clientY) => {
      const box = frameRef.current!.getBoundingClientRect();
      const point = clientX === undefined || clientY === undefined ? { x: 0, y: 0 } : { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 };
      setView((before) => zoomedAt(kept(before, frame, fitted), change(before.zoom), point, frame, fitted));
    };
  });
  useEffect(() => {
    const element = frameRef.current!;
    // React listens to the wheel without the right to stop the page from scrolling
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomTo.current((zoom) => zoom * Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.002)), event.clientX, event.clientY);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (event.key === '+' || event.key === '=') zoomTo.current((zoom) => zoom * 1.5);
      else if (event.key === '-') zoomTo.current((zoom) => zoom / 1.5);
      else if (event.key === '0') setView(FITTED);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      element.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || zoom === 1) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX - x, y: event.clientY - y };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (drag.current) {
      const { x, y } = drag.current;
      setView({ zoom, x: event.clientX - x, y: event.clientY - y });
      return;
    }
    if (event.pointerType !== 'mouse' || width === 0) return;
    const box = frameRef.current!.getBoundingClientRect();
    const left = box.left + box.width / 2 + x - width / 2;
    const top = box.top + box.height / 2 + y - height / 2;
    setPointed(shapeAt(shapes, (event.clientX - left) / width, (event.clientY - top) / height));
  };

  if (!image.thumbnail_url || (preview.error && !url)) {
    return (
      <div ref={frameRef} role="alert" className="grid size-full place-content-center justify-items-center gap-2 px-6 text-center text-sm text-white">
        <ImageOff className="size-7" />
        {image.thumbnail_url ? 'This image could not be loaded' : 'There is no picture of this image'}
        {image.thumbnail_url && (
          <>
            <p className="max-w-xs text-xs text-white/75">{failureOf(preview.error)}</p>
            <Button variant="outline" size="sm" className="mt-1" onClick={() => setAttempt(attempt + 1)}><RefreshCw />Try again</Button>
          </>
        )}
      </div>
    );
  }

  const { bboxes, polygons, bboxes_truncated, polygons_truncated, suggestions } = image.annotation_summary ?? {};
  const missing = [
    display.showBboxes && bboxes_truncated && `${bboxes?.length} boxes`,
    display.showPolygons && polygons_truncated && `${polygons?.length} outlines`,
    suggestions?.truncated && `${suggestions.bboxes.length + suggestions.polygons.length} suggestions`,
  ].filter(Boolean);

  return (
    <div
      ref={frameRef}
      className={cn('relative size-full touch-none select-none overflow-hidden', zoom > 1 && 'cursor-grab active:cursor-grabbing')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onPointerLeave={() => setPointed(null)}
      onDoubleClick={(event) => zoomTo.current((zoom) => (zoom > 1 ? 1 : CLOSE_UP), event.clientX, event.clientY)}
    >
      {width > 0 && (
        <div className="absolute left-1/2 top-1/2" style={{ width, height, transform: `translate(${Math.round(x - width / 2)}px, ${Math.round(y - height / 2)}px)` }}>
          {url && (
            <img
              src={url}
              alt={image.filename}
              draggable={false}
              className="size-full"
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setNatural({ width: naturalWidth, height: naturalHeight })}
            />
          )}
          <AnnotationOverlay shapes={shapes} width={width} height={height} display={display} marksMatches={image.annotation_summary?.match_count != null} onlyLabel={onlyLabel} pointed={pointed && shapes.includes(pointed) ? pointed : null} marked={marked} />
        </div>
      )}
      {!url && <span role="status" aria-label="Loading the image" className="absolute inset-0 m-auto size-8 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none" />}

      <div className="pointer-events-none absolute bottom-3 left-3 right-44 flex flex-wrap items-end gap-1.5">
        {missing.length > 0 && <Note>{`Only the first ${missing.join(' and ')} are drawn`}</Note>}
        {wantsOriginal && !original.blobUrl && <Note>{original.error ? 'Smaller copy. The full size could not be loaded' : 'Loading the full size'}</Note>}
      </div>
      <div className="absolute bottom-3 right-3 flex items-center rounded-xs bg-chip/90 text-white" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
        <ZoomButton label="Zoom out" keys="-" onClick={() => zoomTo.current((zoom) => zoom / 1.5)}><ZoomOut /></ZoomButton>
        <span className="w-11 text-center font-mono text-xs tabular-nums">{zoom.toFixed(1)}×</span>
        <ZoomButton label="Zoom in" keys="+" onClick={() => zoomTo.current((zoom) => zoom * 1.5)}><ZoomIn /></ZoomButton>
        <ZoomButton label="Fit" keys="0" onClick={() => setView(FITTED)}><Maximize2 /></ZoomButton>
      </div>
    </div>
  );
}

const ZoomButton = ({ label, keys, onClick, children }: { label: string; keys: string; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={`${label} (${keys})`} onClick={onClick} className="grid size-8 place-items-center rounded-xs transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white [&_svg]:size-4">
    {children}
  </button>
);
