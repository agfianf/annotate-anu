import { createContext, useContext } from 'react';
import type { ImageValues } from '@/types/explore-boards';

export const PointedImage = createContext<ImageValues | null>(null);

/** Read by what draws the marks and by nothing else, so that moving over the gallery does not draw the charts again. */
export const usePointedImage = () => useContext(PointedImage);
