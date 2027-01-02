/** Every panel somebody can have on the overview. */

import type { PanelKind } from '../panel';
import { FIGURES_PANELS } from './figures';
import { OWN_PANELS } from './own';
import { SetsEnd, SetsPanel } from './SetsPanel';
import { WORK_PANELS } from './work';

const SETS: PanelKind = { id: 'sets', title: 'Temporary sets', group: 'Work', span: 5, sketch: [5, 3, 1], Body: SetsPanel, End: SetsEnd };

export const PANELS: readonly PanelKind[] = [...OWN_PANELS, ...WORK_PANELS, SETS, ...FIGURES_PANELS];
export const panelOf = (id: string) => PANELS.find((panel) => panel.id === id);
