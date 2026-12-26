/**
 * Export Diff Utilities - Functions for computing differences between export versions.
 */

import type {
  Export,
  ResolvedTagInfo,
  ResolvedLabelInfo,
  ExportSummary,
  TagDiff,
  LabelDiff,
  NumericDiff,
  SummaryDiff,
  FilterDiff,
  ExportVersionDiff,
} from '@/types/export';
import { plural } from './format.ts';

// ============================================================================
// Tag/Label Diff Computation
// ============================================================================

/**
 * Compare two arrays of tags by ID and classify as added/removed/unchanged.
 */
export function computeTagDiff(
  tagsA: ResolvedTagInfo[] = [],
  tagsB: ResolvedTagInfo[] = []
): TagDiff {
  const idsA = new Set(tagsA.map((t) => t.id));
  const idsB = new Set(tagsB.map((t) => t.id));
  const tagMapB = new Map(tagsB.map((t) => [t.id, t]));

  return {
    added: tagsB.filter((t) => !idsA.has(t.id)),
    removed: tagsA.filter((t) => !idsB.has(t.id)),
    unchanged: tagsA
      .filter((t) => idsB.has(t.id))
      .map((t) => tagMapB.get(t.id) ?? t), // Use newer version for unchanged
  };
}

/**
 * Compare two arrays of labels by ID and classify as added/removed/unchanged.
 */
export function computeLabelDiff(
  labelsA: ResolvedLabelInfo[] = [],
  labelsB: ResolvedLabelInfo[] = []
): LabelDiff {
  const idsA = new Set(labelsA.map((l) => l.id));
  const idsB = new Set(labelsB.map((l) => l.id));
  const labelMapB = new Map(labelsB.map((l) => [l.id, l]));

  return {
    added: labelsB.filter((l) => !idsA.has(l.id)),
    removed: labelsA.filter((l) => !idsB.has(l.id)),
    unchanged: labelsA
      .filter((l) => idsB.has(l.id))
      .map((l) => labelMapB.get(l.id) ?? l),
  };
}

// ============================================================================
// Numeric Diff Computation
// ============================================================================

/**
 * Compute numeric diff with delta and percent change.
 */
export function computeNumericDiff(before: number, after: number): NumericDiff {
  const delta = after - before;
  const percentChange = before !== 0 ? (delta / before) * 100 : null;

  return {
    before,
    after,
    delta,
    percentChange,
  };
}

/**
 * Compute summary diffs for all counts.
 */
export function computeSummaryDiff(
  summaryA: ExportSummary | undefined,
  summaryB: ExportSummary | undefined
): SummaryDiff {
  const defaultSummary: ExportSummary = {
    image_count: 0,
    annotation_count: 0,
    class_counts: {},
    split_counts: {},
  };

  const a = summaryA ?? defaultSummary;
  const b = summaryB ?? defaultSummary;

  // Merge all class keys
  const allClasses = new Set([
    ...Object.keys(a.class_counts),
    ...Object.keys(b.class_counts),
  ]);
  const classCounts: Record<string, NumericDiff> = {};
  for (const className of allClasses) {
    classCounts[className] = computeNumericDiff(
      a.class_counts[className] ?? 0,
      b.class_counts[className] ?? 0
    );
  }

  // Merge all split keys
  const allSplits = new Set([
    ...Object.keys(a.split_counts),
    ...Object.keys(b.split_counts),
  ]);
  const splitCounts: Record<string, NumericDiff> = {};
  for (const splitName of allSplits) {
    splitCounts[splitName] = computeNumericDiff(
      a.split_counts[splitName] ?? 0,
      b.split_counts[splitName] ?? 0
    );
  }

  return {
    imageCount: computeNumericDiff(a.image_count, b.image_count),
    annotationCount: computeNumericDiff(a.annotation_count, b.annotation_count),
    classCounts,
    splitCounts,
  };
}

// ============================================================================
// Filter Mode Diff
// ============================================================================

/**
 * Compute filter mode diff.
 */
export function computeFilterDiff(
  filterSummaryA: { include_match_mode?: 'AND' | 'OR'; exclude_match_mode?: 'AND' | 'OR' } | undefined,
  filterSummaryB: { include_match_mode?: 'AND' | 'OR'; exclude_match_mode?: 'AND' | 'OR' } | undefined
): FilterDiff {
  const includeA = filterSummaryA?.include_match_mode ?? 'OR';
  const includeB = filterSummaryB?.include_match_mode ?? 'OR';
  const excludeA = filterSummaryA?.exclude_match_mode ?? 'OR';
  const excludeB = filterSummaryB?.exclude_match_mode ?? 'OR';

  return {
    includeMatchMode: {
      before: includeA,
      after: includeB,
      changed: includeA !== includeB,
    },
    excludeMatchMode: {
      before: excludeA,
      after: excludeB,
      changed: excludeA !== excludeB,
    },
  };
}

// ============================================================================
// Main Diff Function
// ============================================================================

/**
 * Compute full diff between two exports.
 *
 * @param exportA - The older/left export
 * @param exportB - The newer/right export
 * @returns Complete diff result
 */
export function computeExportDiff(
  exportA: Export,
  exportB: Export
): ExportVersionDiff {
  const metaA = exportA.resolved_metadata;
  const metaB = exportB.resolved_metadata;

  const tags = computeTagDiff(metaA?.tags, metaB?.tags);
  const excludedTags = computeTagDiff(metaA?.excluded_tags, metaB?.excluded_tags);
  const labels = computeLabelDiff(metaA?.labels, metaB?.labels);
  const summary = computeSummaryDiff(exportA.summary, exportB.summary);
  const filter = computeFilterDiff(metaA?.filter_summary, metaB?.filter_summary);

  // Determine if there are any meaningful changes
  const hasChanges =
    tags.added.length > 0 ||
    tags.removed.length > 0 ||
    excludedTags.added.length > 0 ||
    excludedTags.removed.length > 0 ||
    labels.added.length > 0 ||
    labels.removed.length > 0 ||
    summary.imageCount.delta !== 0 ||
    summary.annotationCount.delta !== 0 ||
    filter.includeMatchMode.changed ||
    filter.excludeMatchMode.changed;

  return {
    exportA,
    exportB,
    tags,
    excludedTags,
    labels,
    summary,
    filter,
    hasChanges,
  };
}

const SPLITS = ['train', 'val', 'test', 'none'];

/** The splits in the order they are used in, whatever order the server kept them in. */
export function inSplitOrder<T>(counts: Record<string, T>): [string, T][] {
  return Object.entries(counts).sort(([a], [b]) => SPLITS.indexOf(a) - SPLITS.indexOf(b));
}

/** The exports from new to old, each with the one it follows. One that failed or is still being built has no numbers, so it is compared with none. */
export function withEarlier(exports: Export[]): { item: Export; before?: Export }[] {
  const sorted = [...exports].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return sorted.map((item, index) => ({
    item,
    before: item.status === 'completed' ? sorted.slice(index + 1).find((other) => other.status === 'completed' && other.export_mode === item.export_mode) : undefined,
  }));
}

/** "2 tags added, 500 fewer images" */
export function describeChanges(older: Export, newer: Export): string {
  const { tags, labels, summary, hasChanges } = computeExportDiff(older, newer);
  const listed = (diff: { added: unknown[]; removed: unknown[] }, noun: string) => [
    diff.added.length > 0 && `${plural(diff.added.length, noun)} added`,
    diff.removed.length > 0 && `${plural(diff.removed.length, noun)} removed`,
  ];
  const counted = ({ delta }: NumericDiff, noun: string) => delta !== 0 && `${Math.abs(delta).toLocaleString()} ${delta > 0 ? 'more' : 'fewer'} ${Math.abs(delta) === 1 ? noun : `${noun}s`}`;
  // More or fewer images change the splits too, which needs no word of its own
  const hasMoved = summary.imageCount.delta === 0 && Object.values(summary.splitCounts).some(({ delta }) => delta !== 0);
  const changes = [
    ...listed(tags, 'tag'),
    ...listed(labels, 'label'),
    counted(summary.imageCount, 'image'),
    counted(summary.annotationCount, 'annotation'),
    hasMoved && 'images moved between splits',
  ].filter(Boolean);
  return changes.join(', ') || (hasChanges ? 'other settings' : 'nothing changed');
}
