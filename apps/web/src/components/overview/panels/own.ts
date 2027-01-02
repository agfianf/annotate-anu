/** The panels of one's own: the README, a note and a filter from Explore. */

import { lazyPanel } from '../lazy-panel';
import type { PanelKind } from '../panel';
import { NoteEnd, ReadmeEnd } from './ends';
import { FilterChoice, FilterEnd } from './FilterParts';

export const OWN_PANELS: PanelKind[] = [
  { id: 'readme', title: 'README', group: 'Your own', span: 5, sketch: [9, 9, 5], Body: lazyPanel(() => import('./ReadmePanel')), End: ReadmeEnd },
  { id: 'note', title: 'Note', group: 'Your own', span: 6, sketch: [9, 6, 9, 4], Body: lazyPanel(() => import('./NotePanel')), End: NoteEnd },
  { id: 'saved', title: 'A filter from Explore', group: 'Your own', span: 6, sketch: [7, 7, 7], Body: lazyPanel(() => import('./FilterPanel')), End: FilterEnd, Setting: FilterChoice },
];
