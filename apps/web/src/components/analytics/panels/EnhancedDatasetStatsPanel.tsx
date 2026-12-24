/**
 * Enhanced Dataset Statistics Panel
 * Consolidated panel combining: Overview + Dimensions + Class Balance + Image Quality
 * Uses tabbed interface for organized display
 *
 * PRESERVES all original charts and interactive features from DatasetStatsPanel
 */

import { useState } from 'react';
import { Loader2, BarChart3, Ruler, Scale, Sparkles, AlertTriangle } from '@/components/ui/icons';
import type { PanelProps } from '@/types/analytics';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { cn } from '@/lib/utils';
import { OverviewTab } from './dataset-stats/OverviewTab';
import { DimensionsTab } from './dataset-stats/DimensionsTab';
import { ClassBalanceTab } from './dataset-stats/ClassBalanceTab';
import { QualityTab } from './dataset-stats/QualityTab';

type TabId = 'overview' | 'dimensions' | 'balance' | 'quality';

interface TabConfig {
  id: TabId;
  label: string;
  icon: typeof BarChart3;
}

const TABS: TabConfig[] = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'dimensions', label: 'Dimensions', icon: Ruler },
  { id: 'balance', label: 'Class Balance', icon: Scale },
  { id: 'quality', label: 'Quality', icon: Sparkles },
];

/**
 * Enhanced Dataset Statistics Panel
 */
export default function EnhancedDatasetStatsPanel({
  projectId,
  onFilterUpdate,
}: PanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const prefersReducedMotion = useReducedMotion();

  const { data, isLoading, error, refetch } = useEnhancedDatasetStats({
    projectId,
    enabled: !!projectId,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-48">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-48 text-red-400">
        <AlertTriangle className="h-6 w-6 mb-2" />
        <span className="text-sm">Failed to load statistics</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-48 text-gray-500">
        <span className="text-sm">No data available</span>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Tab Navigation */}
      <div className="flex border-b border-emerald-500/20 mb-4">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'flex items-center gap-1.5 px-3 py-2 text-sm transition-colors',
              'border-b-2 -mb-px',
              activeTab === tab.id
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-gray-500 hover:text-gray-300 hover:border-gray-600'
            )}
          >
            <tab.icon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto">
        {activeTab === 'overview' && <OverviewTab data={data} prefersReducedMotion={prefersReducedMotion} />}
        {activeTab === 'dimensions' && <DimensionsTab data={data} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />}
        {activeTab === 'balance' && <ClassBalanceTab data={data} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />}
        {activeTab === 'quality' && (
          <QualityTab
            data={data}
            projectId={projectId}
            onRefresh={refetch}
            onFilterUpdate={onFilterUpdate}
            prefersReducedMotion={prefersReducedMotion}
          />
        )}
      </div>
    </div>
  );
}
