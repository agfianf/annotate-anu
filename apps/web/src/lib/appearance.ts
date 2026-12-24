/** How annotations are drawn. */

// Dim level for highlight mode (5 levels as requested)
export type DimLevel = 'none' | 'light' | 'subtle' | 'medium' | 'strong' | 'very-strong';

// Tiny threshold unit type
export type TinyThresholdUnit = 'percentage' | 'pixels';

// Tiny threshold settings with warning and critical levels (separate values per unit)
export interface TinyThresholdSettings {
  unit: TinyThresholdUnit;         // User's chosen unit
  // Percentage-based thresholds (% of image area)
  percentageWarning: number;       // e.g., 2 means 2%
  percentageCritical: number;      // e.g., 0.5 means 0.5%
  // Pixel-based thresholds (in pixels, stored as raw pixels)
  pixelsWarning: number;           // e.g., 2000 means 2000px (displayed as 2 k px)
  pixelsCritical: number;          // e.g., 500 means 500px (displayed as 0.5 k px)
}

// Dim level opacity mapping
export const DIM_LEVEL_MAP: Record<DimLevel, number> = {
  'none': 0,
  'light': 0.2,
  'subtle': 0.3,
  'medium': 0.5,
  'strong': 0.7,
  'very-strong': 0.85,
};

// Appearance settings for canvas display
export interface AppearanceSettings {
  fillOpacity: number;      // 0-100
  selectedOpacity: number;  // 0-100
  strokeWidth: number;      // pixels
  showLabels: boolean;
  showPolygons: boolean;
  showRectangles: boolean;
  showHoverTooltips: boolean;
  // Highlight mode settings
  highlightMode: boolean;   // Enable/disable background dimming
  dimLevel: DimLevel;       // Dim intensity level
  // Tiny annotation detection with warning/critical levels
  tinyThresholdSettings: TinyThresholdSettings;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  fillOpacity: 0,
  selectedOpacity: 30,
  strokeWidth: 2,
  showLabels: false,
  showPolygons: true,
  showRectangles: true,
  showHoverTooltips: true,
  highlightMode: false,
  dimLevel: 'medium',
  tinyThresholdSettings: {
    unit: 'percentage',
    percentageWarning: 2,
    percentageCritical: 0.5,
    pixelsWarning: 2000,
    pixelsCritical: 500,
  },
};

/** Settings saved by earlier versions had one threshold for tiny shapes, then a pair that was shared by both units. */
export function migrated(saved: Record<string, unknown>): Partial<AppearanceSettings> {
  const { tinyThreshold, ...rest } = saved
  const defaults = DEFAULT_APPEARANCE.tinyThresholdSettings
  const tiny = rest.tinyThresholdSettings as Record<string, unknown> | undefined
  if (tiny && 'warningThreshold' in tiny) {
    const kind = tiny.unit === 'pixels' ? 'pixels' : 'percentage'
    return { ...rest, tinyThresholdSettings: { ...defaults, unit: kind, [`${kind}Warning`]: tiny.warningThreshold, [`${kind}Critical`]: tiny.criticalThreshold } }
  }
  if (!tiny && typeof tinyThreshold === 'number') {
    return { ...rest, tinyThresholdSettings: { ...defaults, percentageWarning: tinyThreshold, percentageCritical: tinyThreshold / 4 } }
  }
  return rest
}
