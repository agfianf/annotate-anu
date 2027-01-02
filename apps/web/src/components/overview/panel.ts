/** What a panel of the overview is. Each has a file in `panels/` and a line in `panels/index.ts`. */

import type { ComponentType } from 'react';
import type { ProjectDetail } from '@/lib/api-client';
import type { BoardPanel } from '@/lib/overview-client';

export type PanelGroup = 'Your own' | 'Work' | 'Objects' | 'Images' | 'People';

export interface PanelProps {
  project: ProjectDetail;
  panel: BoardPanel;
}

export interface PanelKind {
  id: string;
  title: string;
  group: PanelGroup;
  /** Width in twelfths when it is added. */
  span: number;
  /** Heights from 1 to 9 of the small picture in the list of panels. */
  sketch: number[];
  /** Who it is for. Without it, everybody. */
  isFor?: (role: ProjectDetail['user_role']) => boolean;
  /** The body. It reads its own data, and shows its own skeleton, error and empty state, with `PanelError` of `components/home/parts`. The board draws the strip with the title, and the lines between panels. */
  Body: ComponentType<PanelProps>;
  /** At the end of the strip: a link to where one acts, or a figure. */
  End?: ComponentType<PanelProps>;
  /** What can be chosen about it while the board is edited, above the body, which does not react then. */
  Setting?: ComponentType<PanelProps & { onChange: (to: Partial<BoardPanel>) => void }>;
}

export const isMaintainer = (role: ProjectDetail['user_role']) => role === 'owner' || role === 'maintainer';
