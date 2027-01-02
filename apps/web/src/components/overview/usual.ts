/** Where a board starts as long as nobody saved one, and which panels of a board this user sees. */

import type { ProjectDetail } from '@/lib/api-client';
import { fill } from '@/lib/board';
import type { Board, BoardPanel, SaveFor } from '@/lib/overview-client';
import { isMaintainer } from './panel';
import { panelOf } from './panels';

type Role = ProjectDetail['user_role'];

const board = (...panels: [id: string, span: number][]): BoardPanel[] => panels.map(([id, span]) => ({ id, span }));

const MAINTAINER = board(['jobs', 8], ['latest', 4], ['odd', 12], ['history', 7], ['people', 5], ['labels', 7], ['sets', 5], ['versions', 12], ['pace', 5], ['images', 7]);
const ANNOTATOR = board(['mine', 7], ['readme', 5], ['odd', 12], ['history', 7], ['mydays', 5], ['sets', 5], ['labels', 7]);
const VIEWER = board(['jobs', 8], ['latest', 4], ['labels', 7], ['pace', 5], ['versions', 12], ['history', 7], ['perimg', 5]);

const usualOf = (role: Role) => (isMaintainer(role) ? MAINTAINER : role === 'annotator' ? ANNOTATOR : VIEWER);

/** A panel that this app has, and that is for this role. */
export const isShown = (id: string, role: Role): boolean => {
  const kind = panelOf(id);
  return !!kind && (kind.isFor?.(role) ?? true);
};

/** What was saved, with the panels that are not shown. */
export const savedPanels = (saved: Board, role: Role): BoardPanel[] => saved.panels ?? usualOf(role);
export const shownPanels = (saved: Board, role: Role): BoardPanel[] => fill(savedPanels(saved, role).filter(({ id }) => isShown(id, role)));

export const SAVE_FOR: { id: SaveFor; label: string; /** After it was saved. */ done: string }[] = [
  { id: 'me', label: 'Only me', done: 'Saved' },
  { id: 'annotators', label: 'All annotators, as their start', done: 'All annotators start with these panels now' },
  { id: 'maintainers', label: 'All maintainers, as their start', done: 'All maintainers start with these panels now' },
  { id: 'viewers', label: 'All viewers, as their start', done: 'All viewers start with these panels now' },
  { id: 'everybody', label: 'Everybody, as their start', done: 'Everybody starts with these panels now' },
];

/** About how high the body of each panel is, so that little moves when it arrives. */
const HEIGHTS: Record<string, number> = { jobs: 342, latest: 342, odd: 330, history: 370, people: 370, labels: 325, sets: 325, versions: 261, pace: 262, images: 262, mine: 221, readme: 221, saved: 250, heat: 330, mydays: 230, days: 230, perimg: 230, note: 190 };
export const heightOf = (id: string) => HEIGHTS[id] ?? 200;
