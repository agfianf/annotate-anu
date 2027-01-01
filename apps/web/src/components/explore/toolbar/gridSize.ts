// The five densities of the image grid, and the one the user last chose.
import { useCallback, useState } from 'react';

export type GridSize = 'xs' | 's' | 'm' | 'l' | 'xl';

interface GridSizeConfig {
  label: string;
  targetRowHeight: number;
}

export const GRID_SIZE_CONFIGS: Record<GridSize, GridSizeConfig> = {
  xs: {
    label: 'Extra Small',
    targetRowHeight: 80,
  },
  s: {
    label: 'Small',
    targetRowHeight: 120,
  },
  m: {
    label: 'Medium',
    targetRowHeight: 200,
  },
  l: {
    label: 'Large',
    targetRowHeight: 300,
  },
  xl: {
    label: 'Extra Large',
    targetRowHeight: 400,
  },
};

export const GRID_SIZES: GridSize[] = ['xs', 's', 'm', 'l', 'xl'];

/** Between the tiles, in px. */
export const GRID_SPACING = 6;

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
