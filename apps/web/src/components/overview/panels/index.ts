/** Every panel somebody can have on the overview. */

import type { PanelKind } from '../panel';
import { FIGURES_PANELS } from './figures';
import { OWN_PANELS } from './own';
import { WORK_PANELS } from './work';

export const PANELS: readonly PanelKind[] = [...OWN_PANELS, ...WORK_PANELS, ...FIGURES_PANELS];
export const panelOf = (id: string) => PANELS.find((panel) => panel.id === id);
