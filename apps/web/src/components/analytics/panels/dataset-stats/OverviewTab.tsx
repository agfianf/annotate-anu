import { motion } from 'framer-motion';
import { HardDrive, Ruler, Tag as TagIcon } from '@/components/ui/icons';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { cn } from '@/lib/utils';
import { TAB_CONTENT_CLASS } from './layout';
import { SectionCard } from './SectionCard';
import { calculateStats, formatFileSize, identifyOutliers } from './stats';

/**
 * Compact Stat Row Component - Readable fonts
 */
function StatRow({ label, value, subValue }: { label: string; value: string | number; subValue?: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-gray-100 last:border-0">
      <span className="text-xs text-gray-500">{label}</span>
      <div className="text-right">
        <span className="text-sm font-semibold text-gray-800">{value}</span>
        {subValue && <span className="text-xs text-gray-400 ml-1">{subValue}</span>}
      </div>
    </div>
  );
}

/**
 * Overview Tab Content - Compact with more stats
 */
export function OverviewTab({
  data,
  prefersReducedMotion,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  prefersReducedMotion: boolean;
}) {
  const tagCounts = data.tag_distribution.map(t => t.count);
  const tagStats = calculateStats(tagCounts);
  const tagOutliers = identifyOutliers(tagCounts).size;
  const totalTagUsage = tagCounts.reduce((a, b) => a + b, 0);
  const balanceScore = tagStats.mean > 0 ? ((1 - tagStats.stdDev / tagStats.mean) * 100) : 0;

  return (
    <div className={TAB_CONTENT_CLASS}>
      {/* Primary Stats - 3 column compact grid */}
      <motion.div
        initial={prefersReducedMotion ? {} : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="grid grid-cols-3 gap-2"
      >
        <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-center">
          <div className="text-[10px] text-gray-500 uppercase font-medium">Images</div>
          <div className="text-base font-bold text-emerald-600">{data.total_images?.toLocaleString() || '-'}</div>
        </div>
        <div className="p-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-center">
          <div className="text-[10px] text-gray-500 uppercase font-medium">Tags</div>
          <div className="text-base font-bold text-blue-600">{data.tag_distribution.length}</div>
        </div>
        <div className="p-2.5 rounded-lg border border-purple-500/30 bg-purple-500/10 text-center">
          <div className="text-[10px] text-gray-500 uppercase font-medium">Balance</div>
          <div className={cn('text-base font-bold', balanceScore >= 70 ? 'text-emerald-600' : balanceScore >= 40 ? 'text-amber-600' : 'text-red-600')}>
            {balanceScore.toFixed(0)}%
          </div>
        </div>
      </motion.div>

      {/* File Size Section */}
      <SectionCard title="Storage" icon={HardDrive} iconColor="text-emerald-400">
        <StatRow label="Average" value={formatFileSize(data.file_size_stats.avg)} />
        <StatRow label="Range" value={`${formatFileSize(data.file_size_stats.min)} - ${formatFileSize(data.file_size_stats.max)}`} />
        {data.file_size_stats.median && <StatRow label="Median" value={formatFileSize(data.file_size_stats.median)} />}
        <StatRow label="Total" value={formatFileSize(data.file_size_stats.avg * data.total_images)} />
      </SectionCard>

      {/* Dimensions Section */}
      <SectionCard title="Dimensions" icon={Ruler} iconColor="text-purple-400">
        <StatRow label="Median Size" value={`${data.median_width} × ${data.median_height}`} subValue="px" />
        <StatRow label="Aspect Ratio" value={data.median_aspect_ratio.toFixed(2)} />
        <StatRow label="Width Range" value={`${data.min_width} - ${data.max_width}`} subValue="px" />
        <StatRow label="Height Range" value={`${data.min_height} - ${data.max_height}`} subValue="px" />
        <StatRow label="Size Buckets" value={data.dimension_histogram.length} />
      </SectionCard>

      {/* Tags Section */}
      <SectionCard title="Tags & Labels" icon={TagIcon} iconColor="text-blue-400">
        <StatRow label="Unique Tags" value={data.tag_distribution.length} />
        <StatRow label="Total Usage" value={totalTagUsage.toLocaleString()} />
        <StatRow label="Avg per Tag" value={tagStats.mean.toFixed(1)} />
        {tagOutliers > 0 && <StatRow label="Outliers" value={tagOutliers} />}
        <StatRow
          label="Imbalance"
          value={data.imbalance_level.charAt(0).toUpperCase() + data.imbalance_level.slice(1)}
          subValue={`(${(data.imbalance_score * 100).toFixed(0)}%)`}
        />
      </SectionCard>
    </div>
  );
}
