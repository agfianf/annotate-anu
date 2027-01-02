/** One image of the gallery. The upper half selects it and starts a drag, the lower half opens it. The gallery listens for both, see `useTileDrag`. */

import { memo, useMemo, useState, useSyncExternalStore, type FocusEvent, type MouseEvent } from 'react';
import { Check, ImageOff, Lightbulb, RefreshCw, X } from '@/components/ui/icons';
import { SoftTag } from '@/components/ui/SoftTag';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import type { AnnotationVisibilityPredicate } from '@/hooks/useDrawnAnnotations';
import type { MetadataFieldKey, VisibilityState } from '@/hooks/useExploreVisibility';
import { DEFAULT_TAG_COLOR, softColors } from '@/lib/colors';
import type { SharedImage } from '@/lib/data-management-client';
import { shapesOf } from '@/lib/drawn-shapes';
import { plural } from '@/lib/format';
import { isSelectedIn, type SelectionStore } from '@/lib/image-selection';
import { selectThumbnailTier, thumbnailUrlFor } from '@/lib/thumbnail-tier';
import { cn } from '@/lib/utils';
import { AnnotationOverlay } from './AnnotationOverlay';
import { CHECKBOX_WIDTH, countWords, placeBadges } from './badge-size';
import { MetadataBadge } from './MetadataBadge';
import { TileHalf } from './TileHalf';
import { VerdictMark } from './VerdictMark';

/** On a lower tile, words would cover most of the picture. They come when the pointer does. */
const LOWEST_WITH_WORDS = 110;
/** A tag with its name and the gap after it, at its widest. The dots of the other tags need some room too. */
const TAG_WIDTH = 92;
const DOTS_WIDTH = 40;

const FIELDS: Record<MetadataFieldKey, (image: SharedImage) => string | null> = {
  filename: ({ filename }) => filename,
  width: ({ width }) => (width ? `${width} px wide` : null),
  height: ({ height }) => (height ? `${height} px high` : null),
  fileSize: ({ file_size_bytes: bytes }) => (bytes ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : null),
  filepath: ({ file_path }) => file_path || null,
  imageId: ({ id }) => `${id.slice(0, 8)}…`,
};
/** The edge and the checkbox of a selected image have the colour of its verdict, and blue while there is none. */
const SELECTED = {
  none: { edge: 'ring-brand-500', box: 'border-brand-500 bg-brand-500' },
  good: { edge: 'ring-success-600', box: 'border-success-700 bg-success-700' },
  needs_fix: { edge: 'ring-red-600', box: 'border-red-600 bg-red-600' },
};
const isName = (field: MetadataFieldKey) => field === 'filename' || field === 'filepath';

function failureOf(error: Error): string {
  const status = Number(/(\d{3})\s*$/.exec(error.message)?.[1]);
  if (status === 404 || status === 410) return 'Not found on the server';
  if (status === 401 || status === 403) return 'Sign in again to see it';
  return 'Could not be loaded';
}

export interface TileLook {
  visibility: VisibilityState;
  shouldShowAnnotation?: AnnotationVisibilityPredicate;
  /** In a review, a chosen image is one that needs a fix. */
  isReviewing: boolean;
  store: SelectionStore;
  onOpen: (image: SharedImage) => void;
  onRemoveTag?: (imageId: string, tagId: string) => void;
}

interface ImageTileProps extends TileLook {
  image: SharedImage;
  index: number;
  width: number;
  height: number;
  /** The one that Tab reaches. */
  isActive: boolean;
}

export const ImageTile = memo(function ImageTile({ image, index, width, height, isActive, store, isReviewing, visibility, shouldShowAnnotation, onOpen, onRemoveTag }: ImageTileProps) {
  const isChosen = useSyncExternalStore(store.subscribe, () => isSelectedIn(store.live(), image.id));
  const pixelRatio = useDevicePixelRatio();
  const [attempt, setAttempt] = useState(0);
  const address = thumbnailUrlFor(image, selectThumbnailTier(width, height, image.width, image.height, pixelRatio));
  const { blobUrl, error } = useAuthenticatedImage(address && attempt > 0 ? `${address}&retry=${attempt}` : address);
  /** What only the tile at hand needs is not in the page for the others. */
  const [isHovered, setIsHovered] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const isAtHand = isHovered || hasFocus;

  const { annotationDisplay: display, metadata, tags: shownTags } = visibility;
  const { showBboxes, showPolygons } = display;
  const summary = image.annotation_summary;
  const shapes = useMemo(() => shapesOf(summary, { boxes: showBboxes, outlines: showPolygons, isShown: shouldShowAnnotation }), [summary, showBboxes, showPolygons, shouldShowAnnotation]);

  const hasRoom = height >= LOWEST_WITH_WORDS;
  const labels = summary ? summary.detection_count + summary.segmentation_count : 0;
  const matches = summary?.match_count ?? null;
  const suggestions = summary?.suggestions?.count ?? 0;
  const verdict = image.review_state ?? null;
  const facts = hasRoom || isAtHand ? (Object.keys(FIELDS) as MetadataFieldKey[]).filter((field) => metadata[field]?.visible && FIELDS[field](image)) : [];
  const badges = placeBadges({ width, height, labels, matches, suggestions, hasVerdict: !isReviewing && !!verdict, hasName: facts.some(isName) });
  const tags = image.tags.filter(({ id }) => shownTags[id] !== false);
  const namedTags = Math.max(2, Math.floor((width - DOTS_WIDTH) / TAG_WIDTH));
  const tabIndex = isActive ? 0 : -1;

  /** From the keyboard or a screen reader. A click of the mouse has a count, and goes to the gallery. */
  const open = (event: MouseEvent) => {
    if (event.detail > 0) return;
    event.stopPropagation();
    onOpen(image);
  };
  const blur = ({ currentTarget, relatedTarget }: FocusEvent) => {
    if (!currentTarget.contains(relatedTarget)) setHasFocus(false);
  };

  const selected = SELECTED[isReviewing ? 'needs_fix' : (verdict ?? 'none')];
  return (
    <div
      // `isolate` and `contain` are there for the speed: without them, the browser sorts and lays out the parts of all tiles together with every frame of a scroll.
      className={cn(
        'group/tile relative isolate shrink-0 cursor-pointer select-none bg-gray-200 [contain:strict]',
        isChosen ? `rounded-none ring-[1.5px] ${selected.edge}` : 'rounded-xs ring-1 ring-gray-200'
      )}
      style={{ width, height }}
      data-index={index}
      data-image-id={image.id}
      role="group"
      aria-label={[image.filename, labels > 0 && plural(labels, 'annotation'), matches !== null && `${matches.toLocaleString()} met the filters`, suggestions > 0 && plural(suggestions, 'open suggestion'), verdict === 'good' && 'reviewed as good', verdict === 'needs_fix' && 'needs a fix'].filter(Boolean).join(', ')}
      onPointerEnter={(event) => event.pointerType === 'mouse' && setIsHovered(true)}
      onPointerLeave={() => setIsHovered(false)}
      onFocus={() => setHasFocus(true)}
      onBlur={blur}
    >
      {blobUrl ? (
        <img src={blobUrl} alt={image.filename} decoding="async" draggable={false} className="size-full object-contain" />
      ) : (
        error && (
          <span className="flex size-full flex-col items-center justify-center gap-1 px-2 text-center text-xs text-gray-700">
            <ImageOff className="size-5 shrink-0 text-gray-500" />
            {hasRoom && <span className="leading-tight">{failureOf(error)}</span>}
            <button
              type="button"
              data-own-press
              data-tile-control="retry"
              tabIndex={tabIndex}
              aria-label={`Try to load ${image.filename} again`}
              title="Try again"
              onClick={() => setAttempt(attempt + 1)}
              className="relative z-10 inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-xs border border-(--control-line) bg-white px-1.5 font-medium text-gray-800 hover:border-brand-300 hover:bg-brand-50"
            >
              <RefreshCw className="size-3" />
              {hasRoom && 'Try again'}
            </button>
          </span>
        )
      )}

      {(shapes.length > 0 || display.highlightMode) && <AnnotationOverlay shapes={shapes} width={width} height={height} display={display} marksMatches={matches !== null} />}

      <input
        type="checkbox"
        checked={isChosen}
        // The gallery hears the click
        onChange={() => {}}
        tabIndex={tabIndex}
        data-tile-control="select"
        aria-label={isReviewing ? `${image.filename} needs a fix` : `Select ${image.filename}`}
        title={`${image.filename}\n${isReviewing ? (isChosen ? 'Take the mark off' : 'Mark to fix') : `${isChosen ? 'Deselect' : 'Select'}, or drag over several`}`}
        className="peer/select absolute inset-x-0 top-0 z-10 h-1/2 cursor-pointer opacity-0"
      />
      <button
        type="button"
        onClick={open}
        tabIndex={tabIndex}
        data-tile-control="open"
        aria-label={`Open ${image.filename}`}
        title={`${image.filename}\nOpen`}
        className="peer/open absolute inset-x-0 bottom-0 z-10 h-1/2 cursor-pointer rounded-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
      />

      <span aria-hidden="true" className="pointer-events-none absolute left-1 top-1 z-20 rounded-xs peer-hover/select:ring-2 peer-hover/select:ring-brand-500 peer-focus-visible/select:outline-2 peer-focus-visible/select:outline-offset-2 peer-focus-visible/select:outline-brand-600">
        {isReviewing ? (
          <VerdictMark verdict={isChosen ? 'needs_fix' : verdict === 'good' ? 'good' : null} />
        ) : (
          <span className={cn('grid size-[18px] place-items-center rounded-xs border', isChosen ? `text-white ${selected.box}` : 'border-gray-300 bg-white/85 dark:border-white/80')}>{isChosen && <Check className="size-3" />}</span>
        )}
      </span>

      <TileHalf half={isReviewing ? 'mark' : 'select'} className="pointer-events-none z-10 peer-hover/select:opacity-100" />
      <TileHalf half="open" className="pointer-events-none z-10 peer-hover/open:opacity-100" />

      {(labels > 0 || suggestions > 0 || (!isReviewing && verdict)) && (
        <span className="pointer-events-none absolute right-1 top-1 z-20 flex gap-0.5 font-mono text-[11px] leading-[18px]">
          {suggestions > 0 && (
            <span className="flex items-center gap-0.5 rounded-xs bg-brand-100 px-1 text-brand-800">
              <Lightbulb className="size-[11px]" />
              {suggestions}
            </span>
          )}
          {labels > 0 && <span className="whitespace-nowrap rounded-xs bg-chip/90 px-1 text-white">{countWords(labels, matches, width)}</span>}
          {!isReviewing && verdict && <VerdictMark verdict={verdict} />}
        </span>
      )}

      {facts.length > 0 && (
        // Beside the checkbox and short of the counts, or below both, so that none of them covers another
        <span className="pointer-events-none absolute z-20 flex flex-col items-start gap-0.5" style={{ top: badges.isBelow ? 25 : 4, left: badges.isBelow ? 4 : CHECKBOX_WIDTH - 2, right: badges.right }}>
          {facts.map((field) => <MetadataBadge key={field} value={FIELDS[field](image)!} isPath={isName(field)} color={metadata[field].color} />)}
        </span>
      )}

      {tags.length > 0 && (
        <span className="pointer-events-none absolute inset-x-1 bottom-1 z-20 flex flex-wrap items-center gap-1">
          {isAtHand && hasRoom
            ? tags.map(({ id, name, color }) => {
                const { ground, text } = softColors(color || DEFAULT_TAG_COLOR);
                return (
                  <span key={id} className="inline-flex max-w-full items-center rounded-xs" style={{ backgroundColor: ground, color: text }}>
                    <SoftTag name={name} color={color || DEFAULT_TAG_COLOR} title={name} isPlain className={cn('max-w-22', onRemoveTag && 'pr-0')} />
                    {onRemoveTag && (
                      <button
                        type="button"
                        onClick={() => onRemoveTag(image.id, id)}
                        tabIndex={tabIndex}
                        data-own-press
                        data-tile-control="remove-tag"
                        aria-label={`Remove tag ${name}`}
                        title="Remove this tag"
                        className="arms-late pointer-events-auto -my-0.5 grid size-6 shrink-0 place-items-center rounded-xs hover:text-red-700 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </span>
                );
              })
            : tags.map(({ id, name, color }, place) =>
                hasRoom && place < namedTags ? (
                  <SoftTag key={id} name={name} color={color || DEFAULT_TAG_COLOR} isPlain className="max-w-22" />
                ) : (
                  place < namedTags + 4 && <span key={id} title={name} className="size-2 rounded-[2px] ring-1 ring-white/80" style={{ backgroundColor: color || DEFAULT_TAG_COLOR }} />
                )
              )}
          {!(isAtHand && hasRoom) && tags.length > namedTags + 4 && <span className="rounded-xs bg-chip/90 px-1 font-mono text-[10px] leading-4 text-white">+{tags.length - namedTags - 4}</span>}
        </span>
      )}
    </div>
  );
});
