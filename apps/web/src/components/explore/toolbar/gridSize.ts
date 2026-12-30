// The five densities of the image grid, and the one the user last chose.
import { useCallback, useState } from 'react';

export type GridSize = 'xs' | 's' | 'm' | 'l' | 'xl';

interface GridSizeConfig {
  key: GridSize;
  label: string;
  shortLabel: string;
  targetRowHeight: number;
  thumbnailSize: string;
}

export const GRID_SIZE_CONFIGS: Record<GridSize, GridSizeConfig> = {
  xs: {
    key: 'xs',
    label: 'Extra Small',
    shortLabel: 'XS',
    targetRowHeight: 80,
    thumbnailSize: '1x',
  },
  s: {
    key: 's',
    label: 'Small',
    shortLabel: 'S',
    targetRowHeight: 120,
    thumbnailSize: '1x',
  },
  m: {
    key: 'm',
    label: 'Medium',
    shortLabel: 'M',
    targetRowHeight: 200,
    thumbnailSize: '2x',
  },
  l: {
    key: 'l',
    label: 'Large',
    shortLabel: 'L',
    targetRowHeight: 300,
    thumbnailSize: '4x',
  },
  xl: {
    key: 'xl',
    label: 'Extra Large',
    shortLabel: 'XL',
    targetRowHeight: 400,
    thumbnailSize: '4x',
  },
};

export const GRID_SIZES: GridSize[] = ['xs', 's', 'm', 'l', 'xl'];

/** Between the tiles, in px. */
export const GRID_SPACING = 4;

const GRID_SIZE_STORAGE_KEY = 'explore-grid-size';
const GRID_WIDTH_STORAGE_KEY = 'explore-grid-width';

function savedGridSize(): GridSize | undefined {
  const stored = localStorage.getItem(GRID_SIZE_STORAGE_KEY);
  return GRID_SIZES.find((size) => size === stored);
}

/** Kept for the next visit: how large a tile gets, and so which thumbnail it asks for, depends on the width of the gallery. */
export function rememberGridWidth(width: number) {
  // A gallery that is hidden measures 0
  if (width > 0) localStorage.setItem(GRID_WIDTH_STORAGE_KEY, String(Math.round(width)));
}

/** How the gallery was laid out last. The width is 0 before the first visit. */
export const lastGridLayout = () => ({
  containerWidth: Number(localStorage.getItem(GRID_WIDTH_STORAGE_KEY)) || 0,
  targetRowHeight: GRID_SIZE_CONFIGS[savedGridSize() ?? 'm'].targetRowHeight,
  spacing: GRID_SPACING,
});

// Hook to manage grid size with localStorage persistence

export function useGridSize(defaultSize: GridSize = 'm') {
  const [size, setSizeState] = useState<GridSize>(() => savedGridSize() ?? defaultSize);

  const setSize = useCallback((newSize: GridSize) => {
    setSizeState(newSize);
    localStorage.setItem(GRID_SIZE_STORAGE_KEY, newSize);
  }, []);

  const config = GRID_SIZE_CONFIGS[size];

  return {
    size,
    setSize,
    config,
  };
}
