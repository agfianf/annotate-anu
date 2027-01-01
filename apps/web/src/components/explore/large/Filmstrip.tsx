/** The images around the open one, with their verdicts. A click goes there. */

import { useLayoutEffect, useRef, useState } from 'react';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import type { SharedImage } from '@/lib/data-management-client';
import { thumbnailUrlFor } from '@/lib/thumbnail-tier';
import { cn } from '@/lib/utils';
import { VerdictMark } from '../VerdictMark';

const WIDTH = 84;
const GAP = 4;

function Frame({ image, isOpen, onOpen }: { image: SharedImage; isOpen: boolean; onOpen: () => void }) {
  const { blobUrl } = useAuthenticatedImage(thumbnailUrlFor(image, '1x'));
  return (
    <button
      type="button"
      // The arrow keys go the same way
      tabIndex={-1}
      onClick={onOpen}
      aria-label={`Open ${image.filename}`}
      aria-current={isOpen || undefined}
      title={image.filename}
      className={cn('relative h-14 shrink-0 overflow-hidden rounded-xs bg-gray-200', isOpen ? 'outline-3 outline-brand-500' : 'opacity-75 transition-opacity hover:opacity-100')}
      style={{ width: WIDTH }}
    >
      {blobUrl && <img src={blobUrl} alt="" draggable={false} className="size-full object-cover" />}
      {image.review_state && <VerdictMark verdict={image.review_state} className="absolute right-0.5 top-0.5" />}
    </button>
  );
}

export function Filmstrip({ images, index, onShow }: { images: readonly SharedImage[]; index: number; onShow: (image: SharedImage) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => setRoom(contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  const count = Math.max(1, Math.floor((room + GAP) / (WIDTH + GAP)));
  const first = Math.max(0, Math.min(index - Math.floor(count / 2), images.length - count));
  return (
    <div className="shrink-0 border-t border-rule bg-band px-4 py-2 max-sm:hidden sm:px-6 [@media(max-height:560px)]:hidden">
      <div ref={ref} role="group" aria-label="Images around this one" className="flex h-14 justify-center" style={{ gap: GAP }}>
        {room > 0 && images.slice(first, first + count).map((image, place) => <Frame key={image.id} image={image} isOpen={first + place === index} onOpen={() => onShow(image)} />)}
      </div>
    </div>
  );
}
