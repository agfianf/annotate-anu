import { useState, useEffect, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  AlertCircle, AlertTriangle, CheckCircle, Clock, Contrast, ExternalLink, Fingerprint, Focus, Palette, Play,
  RefreshCw, Sparkles, Square, Sun, TrendingUp, XCircle, Zap,
} from '@/components/ui/icons';
import type { PanelProps } from '@/types/analytics';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useQualityProgress } from '@/hooks/useQualityProgress';
import { useAnalyticsToast } from '@/hooks/useAnalyticsToast';
import { analyticsApi } from '@/lib/analytics-client';
import { projectQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { QualityHistogram, type QualityMetric } from './QualityHistogram';
import { TAB_CONTENT_CLASS } from './layout';
import { SectionCard } from './SectionCard';

// The quality charts, in the order they are shown.
const QUALITY_METRICS: (QualityMetric & { field: 'quality_distribution' | 'sharpness_histogram' | 'brightness_histogram' | 'contrast_histogram' | 'uniqueness_histogram' | 'red_histogram' | 'green_histogram' | 'blue_histogram' })[] = [
  {
    field: 'quality_distribution',
    title: 'Overall Quality',
    icon: Sparkles,
    color: 'brand',
    explanation: 'Combined quality score from all metrics. Higher = better quality image, Lower = potential issues detected.',
    scale: '0.0 = Poor quality → 1.0 = Excellent quality',
    noun: 'quality',
    toastIcon: '✨',
    filter: (min, max) => ({ quality_min: min, quality_max: max }),
  },
  {
    field: 'sharpness_histogram',
    title: 'Sharpness',
    icon: Focus,
    color: 'cyan',
    explanation: 'Measures image clarity and focus. Higher = sharper, more detailed image. Lower = blurry or out-of-focus.',
    scale: '0.0 = Very blurry → 1.0 = Very sharp',
    noun: 'sharpness',
    toastIcon: '🔍',
    filter: (min, max) => ({ sharpness_min: min, sharpness_max: max }),
  },
  {
    field: 'brightness_histogram',
    title: 'Brightness',
    icon: Sun,
    color: 'amber',
    explanation: 'Average light intensity of the image. Higher = brighter image. Lower = darker image. Optimal: 0.3-0.7.',
    scale: '0.0 = Very dark → 1.0 = Very bright (optimal: 0.3-0.7)',
    noun: 'brightness',
    toastIcon: '☀️',
    filter: (min, max) => ({ brightness_min: min, brightness_max: max }),
  },
  {
    field: 'contrast_histogram',
    title: 'Contrast',
    icon: Contrast,
    color: 'blue',
    explanation: 'Difference between light and dark areas. Higher = more vivid, punchy image. Lower = flat, washed-out look.',
    scale: '0.0 = Flat/washed out → 1.0 = High contrast',
    noun: 'contrast',
    toastIcon: '🎨',
    filter: (min, max) => ({ contrast_min: min, contrast_max: max }),
  },
  {
    field: 'uniqueness_histogram',
    title: 'Uniqueness',
    icon: Fingerprint,
    color: 'purple',
    explanation: 'How distinct this image is from others. Higher = unique image. Lower = similar/duplicate of another image.',
    scale: '0.0 = Duplicate detected → 1.0 = Completely unique',
    noun: 'uniqueness',
    toastIcon: '🔬',
    filter: (min, max) => ({ uniqueness_min: min, uniqueness_max: max }),
  },
  {
    field: 'red_histogram',
    title: 'Red Channel',
    icon: Palette,
    color: 'red',
    explanation: 'Average red color intensity. Higher = more red tones. Lower = less red, cooler tones.',
    scale: '0.0 = No red → 1.0 = Maximum red intensity',
    noun: 'red',
    toastIcon: '🔴',
    filter: (min, max) => ({ red_min: min, red_max: max }),
  },
  {
    field: 'green_histogram',
    title: 'Green Channel',
    icon: Palette,
    color: 'green',
    explanation: 'Average green color intensity. Higher = more green tones. Lower = less green, magenta shift.',
    scale: '0.0 = No green → 1.0 = Maximum green intensity',
    noun: 'green',
    toastIcon: '🟢',
    filter: (min, max) => ({ green_min: min, green_max: max }),
  },
  {
    field: 'blue_histogram',
    title: 'Blue Channel',
    icon: Palette,
    color: 'blue',
    explanation: 'Average blue color intensity. Higher = more blue, cooler tones. Lower = less blue, warmer tones.',
    scale: '0.0 = No blue → 1.0 = Maximum blue intensity',
    noun: 'blue',
    toastIcon: '🔵',
    filter: (min, max) => ({ blue_min: min, blue_max: max }),
  },
];

/**
 * Quality Tab Content with Process Button and Progress Animation
 */
export function QualityTab({
  data,
  projectId,
  onRefresh,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  projectId: string;
  onRefresh: () => void;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { showSuccess } = useAnalyticsToast();
  const { data: project } = useQuery(projectQuery(projectId));
  const mayProcess = !!project && project.user_role !== 'viewer';

  // Use the new quality progress hook for background job management
  const {
    isProcessing,
    isComplete,
    isFailed,
    isCancelled,
    isIdle,
    startJob,
    cancelJob,
    isStarting,
    isCancelling,
    startError,
    cancelError,
    processed,
    failed,
    total,
    progressPct,
    status,
  } = useQualityProgress({ projectId, enabled: true });

  // Local state for sync functionality
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<{ synced: number; pending: number } | null>(null);
  const [dismissedError, setDismissedError] = useState(false);

  // A dismissed error is forgotten when the job state changes. Adjusted during render, so the next
  // error is never drawn hidden.
  const [dismissedAt, setDismissedAt] = useState(status);
  if (dismissedAt !== status) {
    setDismissedAt(status);
    setDismissedError(false);
  }

  const statusIcons = { pending: Clock, processing: RefreshCw, completed: CheckCircle, failed: XCircle };
  const statusColors = { pending: 'text-gray-400', processing: 'text-blue-400', completed: 'text-success-600', failed: 'text-red-400' };

  const totalImages = Object.values(data.quality_status_counts).reduce((a, b) => a + b, 0);
  const completedPercent = totalImages > 0 ? (data.quality_status_counts.completed / totalImages) * 100 : 0;
  const pendingCount = data.quality_status_counts.pending || 0;

  // Check if there might be untracked images (total dataset images > tracked quality images)
  const untrackedCount = Math.max(0, (data.total_images || 0) - totalImages);

  // Show process button if: pending images exist OR untracked images exist (and not already processing)
  const needsProcessing = (pendingCount > 0 || untrackedCount > 0) && isIdle;

  // Derive error from hook or local sync error (can be dismissed)
  const processingError = dismissedError
    ? null
    : startError?.message || cancelError?.message || syncError || (isFailed ? 'Processing failed' : null);

  // Refresh when job completes
  useEffect(() => {
    if (isComplete || isCancelled) {
      onRefresh();
    }
  }, [isComplete, isCancelled, onRefresh]);

  // Sync function - finds untracked images and creates pending records
  const handleSync = useCallback(async () => {
    if (isSyncing || isProcessing) return;
    setIsSyncing(true);
    setSyncError(null);
    setSyncResult(null);

    try {
      const result = await analyticsApi.syncQualityMetrics(projectId);
      setSyncResult({ synced: result.synced, pending: result.pending });
      // Refresh to update counts
      await onRefresh();
    } catch (error) {
      console.error('Sync error:', error);
      setSyncError(error instanceof Error ? error.message : 'Sync failed');
    } finally {
      setIsSyncing(false);
    }
  }, [projectId, isSyncing, isProcessing, onRefresh]);

  // Start quality processing job (background, via Celery)
  const handleProcessQuality = useCallback(() => {
    if (isProcessing || isStarting) return;
    setSyncError(null);
    startJob(50); // batch size of 50
  }, [isProcessing, isStarting, startJob]);

  // Cancel running job
  const handleCancelJob = useCallback(() => {
    if (!isProcessing || isCancelling) return;
    cancelJob();
  }, [isProcessing, isCancelling, cancelJob]);

  return (
    <div className={TAB_CONTENT_CLASS}>
      {/* Sync & Process Buttons Section - Compact */}
      {mayProcess && !isProcessing && !isSyncing && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-2.5 rounded-lg border border-brand-500/30 bg-brand-500/10"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <Zap className="w-3.5 h-3.5 text-brand-600 flex-shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-brand-700">
                  {untrackedCount > 0
                    ? `${untrackedCount} untracked`
                    : pendingCount > 0
                    ? `${pendingCount} pending`
                    : 'Ready'}
                </div>
                <div className="text-[10px] text-gray-600 truncate">
                  {untrackedCount > 0
                    ? 'Sync to discover'
                    : 'Analyze quality metrics'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                onClick={handleSync}
                disabled={isSyncing}
                className="flex items-center gap-1 px-2 py-1.5 border border-gray-300 bg-white hover:bg-gray-100
                           text-gray-800 text-xs font-medium rounded transition-colors
                           focus:outline-none focus:ring-2 focus:ring-brand-500
                           disabled:opacity-50 disabled:cursor-not-allowed"
                title="Find untracked images"
              >
                <RefreshCw className="w-3 h-3" />
                Sync
              </button>
              <button
                onClick={handleProcessQuality}
                disabled={!needsProcessing}
                className="flex items-center gap-1 px-2 py-1.5 bg-primary hover:bg-primary-hover
                           text-primary-foreground text-xs font-medium rounded transition-colors
                           focus:outline-none focus:ring-2 focus:ring-brand-500
                           disabled:opacity-50 disabled:cursor-not-allowed"
                title="Process pending quality metrics"
              >
                <Play className="w-3 h-3" />
                Process
              </button>
            </div>
          </div>
        </motion.div>
      )}

      {/* Syncing State - Compact */}
      {isSyncing && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="p-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10"
        >
          <div className="flex items-center gap-2">
            <motion.div
              animate={prefersReducedMotion ? {} : { rotate: 360 }}
              transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
            >
              <RefreshCw className="w-4 h-4 text-blue-400" />
            </motion.div>
            <div>
              <div className="text-xs font-medium text-blue-300">Syncing...</div>
              <div className="text-[10px] text-gray-500">Finding untracked images</div>
            </div>
          </div>
        </motion.div>
      )}

      {/* Sync Result - Compact */}
      {syncResult && !isSyncing && !isProcessing && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0 }}
          animate={{ opacity: 1 }}
          className="p-2 rounded-lg border border-blue-500/30 bg-blue-500/10 flex items-center justify-between"
        >
          <div className="flex items-center gap-1.5">
            <CheckCircle className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />
            <span className="text-xs text-blue-300">
              {syncResult.synced > 0
                ? `Found ${syncResult.synced} new. ${syncResult.pending} pending.`
                : 'All tracked.'}
            </span>
          </div>
          <button onClick={() => setSyncResult(null)} className="text-[10px] text-gray-500 hover:text-gray-900">
            Dismiss
          </button>
        </motion.div>
      )}

      {/* Processing Progress - Compact */}
      {isProcessing && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="p-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10"
        >
          <div className="flex items-center gap-2 mb-2">
            <motion.div
              animate={prefersReducedMotion ? {} : { rotate: 360 }}
              transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
            </motion.div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-blue-300">Processing</div>
              <div className="text-[10px] text-gray-500">
                {processed}/{total}{failed > 0 && <span className="text-red-400 ml-1">({failed} err)</span>}
              </div>
            </div>
            <div className="text-lg font-bold text-blue-400 tabular-nums">{Math.round(progressPct)}%</div>
            {mayProcess && (
              <button
                onClick={handleCancelJob}
                disabled={isCancelling}
                className="flex items-center gap-0.5 px-1.5 py-1 bg-red-600/20 hover:bg-red-600/40
                           text-red-400 text-[10px] font-medium rounded transition-colors
                           disabled:opacity-50 disabled:cursor-not-allowed"
                title="Cancel"
              >
                <Square className="w-2.5 h-2.5" />
                {isCancelling ? '...' : 'Stop'}
              </button>
            )}
          </div>
          <div className="h-1.5 bg-gray-700 rounded-full overflow-hidden">
            <motion.div
              className="h-full bg-gradient-to-r from-brand-400 to-brand-600 rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${progressPct}%` }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
            />
          </div>
        </motion.div>
      )}

      {/* Processing Error - Compact */}
      {processingError && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0 }}
          animate={{ opacity: 1 }}
          className="p-2 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center gap-1.5"
        >
          <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
          <span className="text-xs text-red-700 flex-1 truncate">{processingError}</span>
          <button
            onClick={() => {
              setDismissedError(true);
              setSyncError(null);
            }}
            className="ml-auto text-xs text-gray-400 hover:text-gray-900"
          >
            Dismiss
          </button>
        </motion.div>
      )}

      {/* Status Overview */}
      <SectionCard
        title="Processing Status"
        icon={RefreshCw}
        iconColor="text-brand-500"
        badge={
          <span className={cn(
            'px-2 py-0.5 rounded text-[10px] font-medium',
            data.quality_status === 'complete' ? 'bg-success-500/20 text-success-700' :
            data.quality_status === 'partial' ? 'bg-amber-500/20 text-amber-400' : 'bg-gray-500/20 text-gray-400'
          )}>
            {completedPercent.toFixed(0)}% Complete
          </span>
        }
      >
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.entries(data.quality_status_counts) as [keyof typeof statusIcons, number][]).map(([status, count]) => {
            const Icon = statusIcons[status];
            const textColors = { pending: 'text-gray-700', processing: 'text-blue-600', completed: 'text-success-600', failed: 'text-red-600' };
            return (
              <div key={status} className="bg-gray-100/50 rounded p-1.5 text-center">
                <Icon className={cn('h-3.5 w-3.5 mx-auto mb-0.5', statusColors[status])} />
                <div className={cn('text-sm font-semibold', textColors[status])}>{count}</div>
                <div className="text-[10px] text-gray-500 capitalize">{status}</div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* Quality Averages */}
      {data.quality_averages && data.quality_status_counts.completed > 0 && (
        <SectionCard title="Average Metrics" icon={TrendingUp} iconColor="text-brand-500">
          <div className="grid grid-cols-4 gap-1.5">
            {data.quality_averages.sharpness != null && (
              <div className="bg-cyan-500/10 rounded p-1.5 text-center border-l-2 border-cyan-500/50">
                <div className="text-[10px] text-gray-500">Sharp</div>
                <div className="text-sm font-semibold text-cyan-700">{((data.quality_averages.sharpness || 0) * 100).toFixed(0)}%</div>
              </div>
            )}
            {data.quality_averages.brightness != null && (
              <div className="bg-amber-500/10 rounded p-1.5 text-center border-l-2 border-amber-500/50">
                <div className="text-[10px] text-gray-500">Bright</div>
                <div className="text-sm font-semibold text-amber-600">{((data.quality_averages.brightness || 0) * 100).toFixed(0)}%</div>
              </div>
            )}
            {data.quality_averages.contrast != null && (
              <div className="bg-blue-500/10 rounded p-1.5 text-center border-l-2 border-blue-500/50">
                <div className="text-[10px] text-gray-500">Contrast</div>
                <div className="text-sm font-semibold text-blue-600">{((data.quality_averages.contrast || 0) * 100).toFixed(0)}%</div>
              </div>
            )}
            {data.quality_averages.uniqueness != null && (
              <div className="bg-purple-500/10 rounded p-1.5 text-center border-l-2 border-purple-500/50">
                <div className="text-[10px] text-gray-500">Unique</div>
                <div className="text-sm font-semibold text-purple-600">{((data.quality_averages.uniqueness || 0) * 100).toFixed(0)}%</div>
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {/* Quality Distribution Charts - Interactive with Multi-Select */}
      {data.quality_status_counts.completed > 0 && (
        <div className="space-y-2">
          {QUALITY_METRICS.map((metric) => (
            <QualityHistogram
              key={metric.field}
              metric={metric}
              buckets={data[metric.field]}
              onFilterUpdate={onFilterUpdate}
              prefersReducedMotion={prefersReducedMotion}
            />
          ))}
        </div>
      )}

      {/* Issue Breakdown */}
      {data.quality_status_counts.completed > 0 && (
        <SectionCard title="Detected Issues" icon={AlertCircle} iconColor="text-amber-500" badge={<span className="text-[10px] text-gray-500">Click to filter</span>}>
          <div className="grid grid-cols-2 gap-1.5">
            {Object.entries(data.issue_breakdown).map(([issue, count]) => (
              <div
                key={issue}
                className={cn(
                  'flex items-center justify-between bg-gray-100/50 rounded p-1.5 transition-colors',
                  count > 0 && 'cursor-pointer hover:bg-amber-100/50'
                )}
                onClick={() => {
                  if (count > 0) {
                    onFilterUpdate({ issues: [issue] });
                    showSuccess(`Filtering by: ${issue.replace(/_/g, ' ')}`, { icon: '⚠️' });
                  }
                }}
                role={count > 0 ? 'button' : undefined}
                tabIndex={count > 0 ? 0 : undefined}
                onKeyDown={(e) => {
                  if (count > 0 && e.key === 'Enter') {
                    onFilterUpdate({ issues: [issue] });
                    showSuccess(`Filtering by: ${issue.replace(/_/g, ' ')}`, { icon: '⚠️' });
                  }
                }}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <AlertCircle className={cn('h-3 w-3 flex-shrink-0', count > 0 ? 'text-amber-500' : 'text-gray-400')} />
                  <span className="text-[10px] text-gray-600 capitalize truncate">{issue.replace(/_/g, ' ')}</span>
                </div>
                <span className={cn('text-xs font-semibold ml-1', count > 0 ? 'text-amber-600' : 'text-gray-400')}>{count}</span>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* Flagged Images */}
      {data.flagged_images.length > 0 && (
        <SectionCard
          title="Flagged Images"
          icon={AlertTriangle}
          iconColor="text-red-400"
          badge={<span className="text-[10px] text-gray-500">Click to view</span>}
        >
          <div className="space-y-1 max-h-32 overflow-y-auto">
            {data.flagged_images.slice(0, 10).map((img) => (
              <div
                key={img.shared_image_id}
                className="flex items-center justify-between bg-gray-100/50 rounded p-1.5 cursor-pointer hover:bg-gray-200/50 transition-colors group"
                onClick={() => {
                  onFilterUpdate({ image_uids: [img.shared_image_id] });
                  showSuccess(`Showing: ${img.filename}`, { icon: '🖼️' });
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onFilterUpdate({ image_uids: [img.shared_image_id] });
                    showSuccess(`Showing: ${img.filename}`, { icon: '🖼️' });
                  }
                }}
              >
                <span className="text-[11px] text-gray-700 truncate flex-1 mr-2 group-hover:text-gray-900">{img.filename}</span>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {img.issues.slice(0, 2).map((issue) => (
                    <span key={issue} className="px-1 py-0.5 bg-red-100 text-red-600 text-[9px] rounded">{issue}</span>
                  ))}
                  <span className="text-[10px] text-gray-500 tabular-nums">{(img.overall_quality * 100).toFixed(0)}%</span>
                  <ExternalLink className="w-2.5 h-2.5 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* No data state - only show when no images at all */}
      {totalImages === 0 && (
        <div className="text-center py-4 text-gray-500">
          <Clock className="h-8 w-8 mx-auto mb-2 opacity-50" />
          <div className="text-sm">No images in dataset</div>
          <div className="text-xs mt-1">Upload images to compute quality metrics</div>
        </div>
      )}

      {/* All processed state */}
      {data.quality_status === 'complete' && pendingCount === 0 && !isProcessing && totalImages > 0 && (
        <motion.div
          initial={prefersReducedMotion ? {} : { opacity: 0 }}
          animate={{ opacity: 1 }}
          className="p-3 rounded-lg border border-success-500/30 bg-success-500/10 flex items-center gap-2"
        >
          <CheckCircle className="w-4 h-4 text-success-600 flex-shrink-0" />
          <div className="text-sm text-success-700">All images have been analyzed</div>
        </motion.div>
      )}
    </div>
  );
}
