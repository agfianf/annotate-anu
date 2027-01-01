import { memo, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { Check, ImageOff, RefreshCw } from '@/components/ui/icons';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import { getTextColorForBackground } from '@/lib/colors';
import { projectImagesApi } from '@/lib/data-management-client';
import { isSelectedIn, type SelectionStore } from '@/lib/image-selection';
import { clipOf, placeInTile, sizeOf, type ExploreObject } from '@/lib/object-crops';
import { cn } from '@/lib/utils';
import { TileHalf } from '../TileHalf';

/** The line with the label below the picture. */
export const CAPTION = 24;

interface ObjectTileProps {
  projectId: string;
  object: ExploreObject;
  index: number;
  width: number;
  /** Of the picture, without the line below it. */
  height: number;
  isBlack: boolean;
  /** Has the one tab stop of the grid. */
  isActive: boolean;
  /** Which objects are selected. Without it there is nothing to do with a selection, and all of the tile opens. */
  store?: SelectionStore;
  onOpen: (object: ExploreObject) => void;
  /** Counts up when somebody tries again. Every picture that failed is then asked for once more, and with that they come together. */
  round: number;
  onRetry: () => void;
}

const neverChanges = () => () => {};

/** One object on black, or with what is around it. As with an image, the upper half selects it and starts a drag, the lower half opens it. */
export const ObjectTile = memo(function ObjectTile({ projectId, object, index, width, height, isBlack, isActive, store, onOpen, round, onRetry }: ObjectTileProps) {
  const [attempt, setAttempt] = useState(0);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const { blobUrl, error } = useAuthenticatedImage(projectImagesApi.cropUrl(projectId, object, attempt));
  if (error && attempt !== round) setAttempt(round);
  const name = object.label_name ?? 'No label';
  const pixels = sizeOf(object);
  // Each tile reads its own state, so a drag over hundreds of objects draws only the ones that change
  const isChosen = useSyncExternalStore(store?.subscribe ?? neverChanges, () => !!store && isSelectedIn(store.live(), object.id));
  /** From the keyboard or a screen reader. A click of the mouse has a count, and goes to the grid. */
  const open = (event: MouseEvent) => {
    if (event.detail > 0) return;
    event.stopPropagation();
    onOpen(object);
  };
  const tabIndex = isActive ? 0 : -1;
  const said = [name, pixels, object.filename].filter(Boolean).join(', ');
  const title = `${name}\n${object.width !== null ? `${object.width} × ${object.height} px\n` : ''}${object.filename}`;

  return (
    <div data-index={index} data-object-id={object.id} data-on-image={object.image_id} className="group/tile relative isolate shrink-0 select-none [contain:strict]" style={{ width, height: height + CAPTION }}>
      <div data-picture className="relative overflow-hidden rounded-xs bg-black" style={{ height }}>
        {blobUrl && (
          <div className="absolute" style={placeInTile(object, { width, height }, isBlack, natural)}>
            <img
              src={blobUrl}
              alt=""
              decoding="async"
              draggable={false}
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setNatural({ width: naturalWidth, height: naturalHeight })}
              className="size-full max-w-none"
              style={{ clipPath: isBlack ? clipOf(object) : undefined }}
            />
            {!isBlack && (
              <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" strokeLinejoin="round" className="absolute inset-0 size-full overflow-visible">
                {[{ color: getTextColorForBackground(object.label_color), line: 3, opacity: 0.5 }, { color: object.label_color, line: 1.5, opacity: 1 }].map(({ color, line, opacity }) => (
                  <polygon key={line} points={object.outline.join(' ')} stroke={color} strokeWidth={line} strokeOpacity={opacity} vectorEffect="non-scaling-stroke" />
                ))}
              </svg>
            )}
          </div>
        )}
      </div>
      <p aria-hidden="true" className="flex items-center gap-1.5 px-0.5 text-xs text-gray-900" style={{ height: CAPTION }}>
        <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: object.label_color }} />
        <span className="truncate">{name}</span>
        {pixels && width >= 100 && <span className="type-figure ml-auto shrink-0 text-gray-600">{pixels}</span>}
      </p>
      {store && (
        <input
          type="checkbox"
          checked={isChosen}
          // The grid hears the click
          onChange={() => {}}
          tabIndex={tabIndex}
          data-select-object={index}
          aria-label={`Select ${said}`}
          title={`${title}\n${isChosen ? 'Deselect' : 'Select'}, or drag over several`}
          className="peer/select absolute inset-x-0 top-0 z-10 cursor-pointer opacity-0"
          style={{ height: height / 2 }}
        />
      )}
      <button
        type="button"
        data-object={index}
        tabIndex={tabIndex}
        onClick={open}
        aria-label={said}
        title={`${title}\nOpen`}
        className="peer/open absolute inset-x-0 bottom-0 z-10 cursor-pointer rounded-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
        style={{ top: store ? height / 2 : 0 }}
      />
      <span aria-hidden="true" className={cn('pointer-events-none absolute inset-x-0 top-0 rounded-xs', isChosen && 'ring-[3px] ring-inset ring-brand-500')} style={{ height }} />
      {/* Halves of the picture, which ends above the line with the label */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 opacity-0 transition-opacity duration-150 motion-reduce:transition-none peer-hover/select:opacity-100" style={{ height }}>
        <TileHalf half="select" className="opacity-100!" />
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 opacity-0 transition-opacity duration-150 motion-reduce:transition-none peer-hover/open:opacity-100" style={{ height }}>
        <TileHalf half="open" className="opacity-100!" />
      </div>
      {/* Small objects have no room for an empty box, so it comes with the pointer or the focus */}
      {store && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-1 top-1 z-20 grid size-[18px] place-items-center rounded-xs border peer-focus-visible/select:opacity-100 peer-focus-visible/select:outline-2 peer-focus-visible/select:outline-offset-2 peer-focus-visible/select:outline-brand-500 peer-hover/select:opacity-100 peer-hover/open:opacity-100',
            isChosen ? 'border-brand-500 bg-brand-500 text-white' : 'border-gray-300 bg-white/85 opacity-0 dark:border-white/80'
          )}
        >
          {isChosen && <Check className="size-3" />}
        </span>
      )}
      {error && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 grid place-content-center justify-items-center gap-1.5 text-white" style={{ height }}>
          <ImageOff className="size-5 text-white/70" />
          <button
            type="button"
            data-own-press
            tabIndex={tabIndex}
            aria-label={`Try to load ${name} again`}
            title="Try again"
            onClick={onRetry}
            className="pointer-events-auto grid size-7 place-items-center rounded-xs border border-white/40 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});
