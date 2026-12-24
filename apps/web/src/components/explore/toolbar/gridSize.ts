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

// Hook to manage grid size with localStorage persistence
const GRID_SIZE_STORAGE_KEY = 'explore-grid-size';

export function useGridSize(defaultSize: GridSize = 'm') {
  const [size, setSizeState] = useState<GridSize>(() => {
    const stored = localStorage.getItem(GRID_SIZE_STORAGE_KEY);
    if (stored && GRID_SIZES.includes(stored as GridSize)) {
      return stored as GridSize;
    }
    return defaultSize;
  });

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
