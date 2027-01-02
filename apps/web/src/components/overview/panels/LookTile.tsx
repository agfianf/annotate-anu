/** One sample of what needs a look: the shape cut out of its image, what is wrong with it, and the job it is in. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { ImageOff } from '@/components/ui/icons';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import { imagesApi } from '@/lib/api-client';
import type { LookKind, LookSample } from '@/lib/overview-client';
import { cutOf, drawnBox, lookCaption, LOOK_KINDS } from '@/lib/overview-figures';
import { thumbnailUrlFor } from '@/lib/thumbnail-tier';

/** Width over height of a tile. */
const TILE = 1.1;
/** The longer side of the small picture of an image in its job. */
const SMALL = 512;
/** As wide as a tile gets, about. */
const NEEDED = 260;

/** The color of the second one of two shapes, which is dashed too. */
const SECOND = '#ff2d3d';

function Picture({ sample: { image_id, job, shapes } }: { sample: LookSample }) {
  /** Width over height, as the picture itself says. The size in the database can be unknown, or from before a camera's turn was applied. */
  const [shape, setShape] = useState<number | null>(null);
  const small = useAuthenticatedImage(imagesApi.getImageUrl('', String(job.id), image_id));
  const cut = shape && cutOf(shapes, shape, TILE);
  // Only for what is small on its image: twice as many pixels, and still no original of many megabytes. Its address needs the name of the file
  const isCoarse = !!cut && cut.width * SMALL * Math.min(shape, 1) < NEEDED;
  const { data: image } = useQuery({ queryKey: ['job-image', image_id], queryFn: () => imagesApi.get(image_id), enabled: isCoarse, retry: false, staleTime: Infinity });
  const sharp = useAuthenticatedImage(image ? thumbnailUrlFor({ thumbnail_url: imagesApi.getImageUrl(image.s3_key) }, '4x') : null);
  const url = sharp.blobUrl ?? small.blobUrl;

  return (
    <span className="relative block overflow-hidden rounded-xs bg-black" style={{ aspectRatio: TILE }}>
      {!cut && !small.error && <span className="skeleton absolute inset-0" />}
      {small.error && <ImageOff className="absolute inset-0 m-auto size-5 text-white/70" />}
      {url && (
        <span className="absolute" style={cut ? { left: `${(-100 * cut.left) / cut.width}%`, top: `${(-100 * cut.top) / cut.height}%`, width: `${100 / cut.width}%`, height: `${100 / cut.height}%` } : { visibility: 'hidden' }}>
          <img src={url} alt="" decoding="async" draggable={false} onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setShape(naturalWidth / naturalHeight)} className="size-full max-w-none" />
          {cut && (
            <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" fill="none" className="absolute inset-0 size-full overflow-visible">
              {shapes.map(({ box, color }, index) => {
                const place = drawnBox(box, cut);
                return (
                  <g key={index}>
                    <rect {...place} stroke="#000" strokeOpacity="0.5" strokeWidth="4.5" vectorEffect="non-scaling-stroke" />
                    <rect {...place} stroke={index > 0 ? SECOND : (color ?? '#fff')} strokeWidth="2.5" strokeDasharray={index > 0 ? '6 4' : undefined} vectorEffect="non-scaling-stroke" />
                  </g>
                );
              })}
            </svg>
          )}
        </span>
      )}
    </span>
  );
}

export function LookTile({ kind, sample }: { kind: LookKind; sample: LookSample }) {
  const caption = lookCaption(kind, sample);
  const job = `Job ${sample.job.number}, ${sample.job.task_name}`;
  const said = [caption ?? LOOK_KINDS[kind].title, job].join('. ');
  return (
    <Link to="/annotation" search={{ jobId: String(sample.job.id), imageId: sample.image_id }} aria-label={`${said}. Open the image in its job`} title={said} className="group block min-w-0">
      <Picture key={sample.image_id} sample={sample} />
      {caption && <span className="mt-2 block truncate text-xs font-medium text-gray-900 group-hover:underline">{caption}</span>}
      <span className={`block truncate text-xs text-gray-600 ${caption ? 'mt-0.5' : 'mt-2 group-hover:underline'}`}>{job}</span>
    </Link>
  );
}
