export interface HistogramTheme<T> {
  gradient?: {
    from: string;
    to: string;
    selectedFrom: string;
    selectedTo: string;
  };
  getFill?: (entry: T, index: number) => string;
  selectionBackground?: {
    selected: string;
    unselected: string;
  };
  selectedStroke: string;
  selectedStrokeWidth?: number;
  opacity?: {
    default: number;
    selected: number;
    unselected: number;
  };
  cellClassName?: string;
}

export const HISTOGRAM_THEMES = {
  purple: {
    gradient: {
      from: '#8B5CF6',
      to: '#7C3AED',
      selectedFrom: '#7C3AED',
      selectedTo: '#6D28D9',
    },
    selectionBackground: {
      selected: 'rgba(139, 92, 246, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #5B21B6)',
  },
  orange: {
    gradient: {
      from: '#F97316',
      to: '#EA580C',
      selectedFrom: '#EA580C',
      selectedTo: '#C2410C',
    },
    selectionBackground: {
      selected: 'rgba(249, 115, 22, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #9A3412)',
  },
  brand: {
    gradient: {
      from: 'var(--color-brand-400)',
      to: 'var(--color-brand-500)',
      selectedFrom: 'var(--color-brand-600)',
      selectedTo: 'var(--color-brand-700)',
    },
    selectionBackground: {
      selected: 'color-mix(in srgb, var(--color-brand-500) 12%, transparent)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, var(--color-brand-800))',
  },
  blue: {
    gradient: {
      from: '#3B82F6',
      to: '#2563EB',
      selectedFrom: '#2563EB',
      selectedTo: '#1D4ED8',
    },
    selectionBackground: {
      selected: 'rgba(59, 130, 246, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #1E40AF)',
  },
  amber: {
    gradient: {
      from: '#F59E0B',
      to: '#D97706',
      selectedFrom: '#D97706',
      selectedTo: '#B45309',
    },
    selectionBackground: {
      selected: 'rgba(245, 158, 11, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #92400E)',
  },
  cyan: {
    gradient: {
      from: '#06B6D4',
      to: '#0891B2',
      selectedFrom: '#0891B2',
      selectedTo: '#0E7490',
    },
    selectionBackground: {
      selected: 'rgba(6, 182, 212, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #155E75)',
  },
  red: {
    gradient: {
      from: '#EF4444',
      to: '#DC2626',
      selectedFrom: '#DC2626',
      selectedTo: '#B91C1C',
    },
    selectionBackground: {
      selected: 'rgba(239, 68, 68, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #991B1B)',
  },
  green: {
    gradient: {
      from: '#22C55E',
      to: '#16A34A',
      selectedFrom: '#16A34A',
      selectedTo: '#15803D',
    },
    selectionBackground: {
      selected: 'rgba(34, 197, 94, 0.15)',
      unselected: 'var(--chart-rest, rgba(60, 60, 60, 0.05))',
    },
    selectedStroke: 'var(--chart-chosen, #166534)',
  },
} as const;
