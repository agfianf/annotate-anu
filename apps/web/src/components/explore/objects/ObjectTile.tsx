import { memo, useState } from 'react';
import { ImageOff, RefreshCw } from '@/components/ui/icons';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import { getTextColorForBackground } from '@/lib/colors';
import { projectImagesApi } from '@/lib/data-management-client';
import { clipOf, placeInTile, sizeOf, type ExploreObject } from '@/lib/object-crops';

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
  onOpen: (object: ExploreObject) => void;
  /** Counts up when somebody tries again. Every picture that failed is then asked for once more, and with that they come together. */
  round: number;
  onRetry: () => void;
}

/** One object on black, or with what is around it. */
export const ObjectTile = memo(function ObjectTile({ projectId, object, index, width, height, isBlack, isActive, onOpen, round, onRetry }: ObjectTileProps) {
  const [attempt, setAttempt] = useState(0);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const { blobUrl, error } = useAuthenticatedImage(projectImagesApi.cropUrl(projectId, object, attempt));
  if (error && attempt !== round) setAttempt(round);
  const name = object.label_name ?? 'No label';
  const pixels = sizeOf(object);

  return (
    <div className="relative shrink-0 [contain:strict]" style={{ width, height: height + CAPTION }}>
      <div className="relative overflow-hidden rounded-xs bg-black" style={{ height }}>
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
      <button
        type="button"
        data-object={index}
        data-object-id={object.id}
        data-on-image={object.image_id}
        tabIndex={isActive ? 0 : -1}
        onClick={() => onOpen(object)}
        aria-label={[name, pixels, object.filename].filter(Boolean).join(', ')}
        title={`${name}\n${object.width !== null ? `${object.width} × ${object.height} px\n` : ''}${object.filename}`}
        className="absolute inset-0 cursor-pointer rounded-xs ring-inset hover:ring-2 hover:ring-brand-500 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600"
      />
      {error && (
        <div className="absolute inset-x-0 top-0 grid place-content-center justify-items-center gap-1.5 text-white" style={{ height }}>
          <ImageOff className="size-5 text-white/70" />
          <button
            type="button"
            tabIndex={isActive ? 0 : -1}
            aria-label={`Try to load ${name} again`}
            title="Try again"
            onClick={onRetry}
            className="grid size-7 place-items-center rounded-xs border border-white/40 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});
