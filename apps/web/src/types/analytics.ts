/** The charts beside the gallery of Explore. */

import type { IconComponent } from '@/components/ui/icons';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';

/** The boards of charts. Saved layouts name them, so these words stay. */
export type PanelType = 'dataset-stats' | 'object-stats' | 'annotation-analysis';

/** What a chart may change. A field that is there without a value takes its filter off, and one that is left out stays as it is. */
export type ChartFilters = Omit<ImageFilterContract, 'search' | 'task_ids' | 'job_id' | 'is_annotated'>;

export interface BoardProps {
  projectId: string;
  filters: ImageFilterContract;
  onFilterUpdate: (change: ChartFilters) => void;
  /** One that is in a tab behind another stays as it was and asks for nothing. */
  isActive: boolean;
}

export interface PanelDefinition {
  type: PanelType;
  name: string;
  description: string;
  icon: IconComponent;
  component: React.LazyExoticComponent<React.ComponentType<BoardProps>>;
}
