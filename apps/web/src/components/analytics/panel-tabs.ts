/** Which boards of charts are open beside the gallery, and which of them is in front. A board is open once or not at all, so its type is all there is to know of it. */

import type { PanelType } from '@/types/analytics';

export interface PanelTabs {
  open: PanelType[];
  active: PanelType | null;
  /** The switch to the objects brought the board to the front that is there, not the person. */
  isMoved?: true;
}

/** Opens a board, or goes to the one that is open already. */
export const openTab = ({ open }: PanelTabs, type: PanelType): PanelTabs => ({ open: open.includes(type) ? open : [...open, type], active: type });

export function closeTab({ open, active }: PanelTabs, type: PanelType): PanelTabs {
  const left = open.filter((other) => other !== type);
  return { open: left, active: active === type ? (left[0] ?? null) : active };
}

/**
 * The boards follow what the gallery shows: images have one, and boxes and polygons the other. Only where a board is open already, since not everybody wants one. Back at the images the board of before returns, unless somebody chose a board in the meantime.
 */
export function followGallery(tabs: PanelTabs, isObjects: boolean): PanelTabs {
  const { open, active, isMoved } = tabs;
  if (isObjects) return active === 'dataset-stats' ? { ...openTab(tabs, 'annotation-analysis'), isMoved: true } : tabs;
  return { open, active: isMoved ? 'dataset-stats' : active };
}

/** Reads what the browser kept. Up to January 2027 the same board could be open several times; of those one stays. */
export function readTabs(saved: string | null, isKnown: (type: string) => type is PanelType): PanelTabs {
  let panels: unknown;
  try {
    panels = JSON.parse(saved ?? '[]');
  } catch {
    panels = [];
  }
  const types = Array.isArray(panels) ? panels.map((panel: { type?: unknown } | null) => String(panel?.type)) : [];
  const open = [...new Set(types)].filter(isKnown);
  return { open, active: open[0] ?? null };
}

/** In the shape that earlier versions read too. */
export const writeTabs = ({ open }: PanelTabs) => JSON.stringify(open.map((type) => ({ id: type, type })));
