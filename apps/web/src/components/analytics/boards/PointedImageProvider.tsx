/** The image under the pointer in the gallery: every chart shows where it stands. */

import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { imageValuesQuery } from '@/lib/board-queries';
import { PointedImage } from './pointed-image-context';

/** So many images are asked for at once, those around the one that is pointed at. */
const BATCH = 50;

export function PointedImageProvider({ projectId, imageIds, children }: { projectId: string; imageIds: string[]; children: ReactNode }) {
  const [pointed, setPointed] = useState<string | null>(null);

  useEffect(() => {
    const look = ({ target }: Event) => setPointed((target as Element).closest?.('[data-image-id]')?.getAttribute('data-image-id') ?? null);
    const leave = () => setPointed(null);
    document.addEventListener('pointerover', look);
    document.addEventListener('focusin', look);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      document.removeEventListener('pointerover', look);
      document.removeEventListener('focusin', look);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, []);

  const place = pointed ? imageIds.indexOf(pointed) : -1;
  const start = Math.floor(place / BATCH) * BATCH;
  const { data } = useQuery({
    ...imageValuesQuery(projectId, place === -1 ? [] : imageIds.slice(start, start + BATCH)),
    enabled: place !== -1,
    placeholderData: keepPreviousData,
  });

  return <PointedImage value={(pointed && data?.[pointed]) || null}>{children}</PointedImage>;
}
