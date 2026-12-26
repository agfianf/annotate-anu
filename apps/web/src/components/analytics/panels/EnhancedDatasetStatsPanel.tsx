/** The figures of a dataset: its images, their dimensions, their tags and their quality. */

import { useState } from 'react';
import { ErrorState } from '@/components/ui/PageState';
import type { PanelProps } from '@/types/analytics';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { cn } from '@/lib/utils';
import { PanelSkeleton } from '../PanelSkeleton';
import { OverviewTab } from './dataset-stats/OverviewTab';
import { DimensionsTab } from './dataset-stats/DimensionsTab';
import { ClassBalanceTab } from './dataset-stats/ClassBalanceTab';
import { QualityTab } from './dataset-stats/QualityTab';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'dimensions', label: 'Dimensions' },
  { id: 'tags', label: 'Tags' },
  { id: 'quality', label: 'Quality' },
] as const;

export default function EnhancedDatasetStatsPanel({ projectId, onFilterUpdate }: PanelProps) {
  const [activeTab, setActiveTab] = useState<(typeof TABS)[number]['id']>('overview');
  const prefersReducedMotion = useReducedMotion();
  const { data, error, isFetching, refetch } = useEnhancedDatasetStats({ projectId, enabled: !!projectId });

  if (!data) {
    return error ? <ErrorState title="Could not load the statistics" error={error} onRetry={() => void refetch()} isRetrying={isFetching} /> : <PanelSkeleton />;
  }

  return (
    <div className="flex h-full flex-col">
      <div role="group" aria-label="Statistics" className="flex shrink-0 gap-4 overflow-x-auto border-b border-gray-200 px-4 scrollbar-none">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={cn(
              'py-2.5 text-[13px] font-medium transition-colors focus-visible:-outline-offset-2',
              // A shadow, since Explore gives every border one grey
              activeTab === id ? 'text-brand-700 shadow-[inset_0_-2px_0_var(--color-brand-600)]' : 'text-gray-600 hover:text-gray-900'
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'overview' && <OverviewTab data={data} />}
        {activeTab === 'dimensions' && <DimensionsTab data={data} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />}
        {activeTab === 'tags' && <ClassBalanceTab data={data} onFilterUpdate={onFilterUpdate} />}
        {activeTab === 'quality' && (
          <QualityTab data={data} projectId={projectId} onRefresh={refetch} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />
        )}
      </div>
    </div>
  );
}
