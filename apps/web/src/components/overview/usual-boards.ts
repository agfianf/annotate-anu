/** Where the board of each role starts as long as nobody saved one. Without the panels themselves, because pages that only load the overview ahead read this too. */

import type { ProjectDetail } from '@/lib/api-client';
import type { Board, BoardPanel } from '@/lib/overview-client';
import { isMaintainer } from './panel';

type Role = ProjectDetail['user_role'];

const board = (...panels: [id: string, span: number][]): BoardPanel[] => panels.map(([id, span]) => ({ id, span }));

const MAINTAINER = board(['jobs', 8], ['latest', 4], ['odd', 12], ['history', 7], ['people', 5], ['labels', 7], ['sets', 5], ['versions', 12], ['pace', 5], ['images', 7]);
const ANNOTATOR = board(['mine', 7], ['readme', 5], ['odd', 12], ['history', 7], ['mydays', 5], ['sets', 5], ['labels', 7]);
const VIEWER = board(['jobs', 8], ['latest', 4], ['labels', 7], ['pace', 5], ['versions', 12], ['history', 7], ['perimg', 5]);

const usualOf = (role: Role) => (isMaintainer(role) ? MAINTAINER : role === 'annotator' ? ANNOTATOR : VIEWER);

/** What was saved, with the panels that are not shown. */
export const savedPanels = (saved: Board, role: Role): BoardPanel[] => saved.panels ?? usualOf(role);
