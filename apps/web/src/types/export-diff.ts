/**
 * Export Diff Types - Types for comparing export versions.
 */

import type {
  Export,
  ResolvedTagInfo,
  ResolvedLabelInfo,
} from './export';

// ============================================================================
// Diff Item Types
// ============================================================================

export interface TagDiff {
  added: ResolvedTagInfo[];
  removed: ResolvedTagInfo[];
  unchanged: ResolvedTagInfo[];
}

export interface LabelDiff {
  added: ResolvedLabelInfo[];
  removed: ResolvedLabelInfo[];
  unchanged: ResolvedLabelInfo[];
}

// ============================================================================
// Numeric Diff Types
// ============================================================================

export interface NumericDiff {
  before: number;
  after: number;
  delta: number;
  percentChange: number | null; // null if before is 0
}

export interface SummaryDiff {
  imageCount: NumericDiff;
  annotationCount: NumericDiff;
  classCounts: Record<string, NumericDiff>;
  splitCounts: Record<string, NumericDiff>;
}

// ============================================================================
// Filter Diff Types
// ============================================================================

export interface FilterModeDiff {
  before: 'AND' | 'OR';
  after: 'AND' | 'OR';
  changed: boolean;
}

export interface FilterDiff {
  includeMatchMode: FilterModeDiff;
  excludeMatchMode: FilterModeDiff;
}

// ============================================================================
// Main Diff Result
// ============================================================================

export interface ExportVersionDiff {
  exportA: Export; // Older version (left side)
  exportB: Export; // Newer version (right side)
  tags: TagDiff;
  excludedTags: TagDiff;
  labels: LabelDiff;
  summary: SummaryDiff;
  filter: FilterDiff;
  hasChanges: boolean;
}
