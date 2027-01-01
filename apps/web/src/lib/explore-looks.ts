/** Ready-made looks for the annotations on the tiles of Explore. */

import type { AnnotationDisplayState } from '../hooks/useExploreVisibility';

/** What a look sets. What is shown at all and how dark the rest gets are none of its business. */
export type ExploreLook = Pick<AnnotationDisplayState, 'strokeWidth' | 'strokeOpacity' | 'fillOpacity' | 'showLabels'>;

interface NamedLook {
  name: string;
  /** What it is good for. */
  description: string;
  look: ExploreLook;
}

/** From the quietest to the loudest. */
export const LOOKS: readonly NamedLook[] = [
  { name: 'Fine', description: 'Thin lines, to see whether an edge is exact', look: { strokeWidth: 'thin', strokeOpacity: 'solid', fillOpacity: 'none', showLabels: false } },
  { name: 'Outline', description: 'Lines only. This is how the page starts', look: { strokeWidth: 'normal', strokeOpacity: 'solid', fillOpacity: 'none', showLabels: false } },
  { name: 'Bold', description: 'Thick lines, for busy images and small tiles', look: { strokeWidth: 'thick', strokeOpacity: 'solid', fillOpacity: 'light', showLabels: false } },
  { name: 'Filled', description: 'Filled shapes, to see what is covered and what is not', look: { strokeWidth: 'normal', strokeOpacity: 'solid', fillOpacity: 'strong', showLabels: false } },
  { name: 'Named', description: 'The label at every shape, to check them', look: { strokeWidth: 'normal', strokeOpacity: 'solid', fillOpacity: 'light', showLabels: true } },
];

/** The ready-made look that the annotations have now. Undefined once something was set by hand. */
export const lookOf = (display: ExploreLook): NamedLook | undefined =>
  LOOKS.find(({ look }) => (Object.keys(look) as Array<keyof ExploreLook>).every((key) => look[key] === display[key]));
