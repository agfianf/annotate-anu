/**
 * Hook to calculate justified layout from images array
 */

import { useMemo } from 'react';
import type { SharedImage } from '../lib/data-management-client';
import { layoutGallery } from '../lib/justified-layout';
import { placeRows, type PlacedImage } from '../lib/placed-rows';

export type ImageWithRowInfo = PlacedImage<SharedImage>;

interface UseJustifiedRowsOptions {
  images: SharedImage[];
  containerWidth: number;
  targetRowHeight: number;
  spacing: number;
}

export function useJustifiedRows({
  images,
  containerWidth,
  targetRowHeight,
  spacing,
}: UseJustifiedRowsOptions) {
  const calculated = useMemo(
    () => layoutGallery(images, { containerWidth, targetRowHeight, spacing }),
    [images, containerWidth, targetRowHeight, spacing]
  );

  // A new page lays out every image again. Rows that come out as before keep their objects, so that the ones on screen are not drawn again.
  return useMemo(() => {
    const { rows, rowImageLists } = placeRows(images, calculated.rows);
    return { layout: { rows, totalHeight: calculated.totalHeight }, rowImageLists };
  }, [images, calculated]);
}
