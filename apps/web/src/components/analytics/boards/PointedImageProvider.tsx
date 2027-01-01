/** The image or the single object under the pointer in the gallery: every chart shows where it stands. */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { imageValuesQuery } from '@/lib/board-queries';
import { PointedImage } from './pointed-image-context';

/** So many images are asked for at once, those around the one that is pointed at. */
const BATCH = 50;

export function PointedImageProvider({ projectId, imageIds, children }: { projectId: string; imageIds: string[]; children: ReactNode }) {
  const [tile, setTile] = useState<HTMLElement | null>(null);
  const pointed = tile?.dataset.imageId ?? tile?.dataset.onImage ?? null;
  const objectId = tile?.dataset.objectId;

  useEffect(() => {
    const look = ({ target }: Event) => setTile((target as Element).closest?.<HTMLElement>('[data-image-id], [data-object-id]') ?? null);
    const leave = () => setTile(null);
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

  const values = (pointed && data?.[pointed]) || null;
  const value = useMemo(
    () => values && { numbers: { ...values.numbers, object_count: values.objects.length }, objects: objectId ? values.objects.filter(({ id }) => id === objectId) : values.objects },
    [values, objectId]
  );

  return <PointedImage value={value}>{children}</PointedImage>;
}
