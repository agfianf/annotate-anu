/** Whether the charts are open beside the gallery, and which board is in front. The three boards are always there, so this is all there is to know. */

import type { PanelType } from '@/types/analytics';

/** Where the browser keeps them. */
export const tabsKey = (projectId: string | number) => `explore-analytics-panels-${projectId}`;

export interface PanelTabs {
  isOpen: boolean;
  /** Kept while the charts are folded, so that they open where they were. */
  active: PanelType;
  /** The switch to the objects brought the board to the front that is there, not the person. */
  isMoved?: true;
}

/** Folded, and at the images the first time they open. */
export const AT_FIRST: PanelTabs = { isOpen: false, active: 'dataset-stats' };

export const openTab = (_: PanelTabs, type: PanelType): PanelTabs => ({ isOpen: true, active: type });

export const toggleTabs = (tabs: PanelTabs): PanelTabs => ({ ...tabs, isOpen: !tabs.isOpen });

/**
 * The boards follow what the gallery shows: whole images have one, and single objects another. That never opens them where they are folded. Back at the images the board of before returns, unless somebody chose a board in the meantime.
 */
export function followGallery(tabs: PanelTabs, isObjects: boolean): PanelTabs {
  const { isOpen, active, isMoved } = tabs;
  if (isObjects) return active === 'dataset-stats' ? { isOpen, active: 'object-stats', isMoved: true } : tabs;
  return isMoved ? { isOpen, active: 'dataset-stats' } : tabs;
}

/** Reads what the browser kept: a list of the open boards, the one in front first. Until January 2027 each could be closed by itself, so any that was open means that the charts are. */
export function readTabs(saved: string | null, isKnown: (type: string) => type is PanelType): PanelTabs {
  let panels: unknown;
  try {
    panels = JSON.parse(saved ?? '[]');
  } catch {
    panels = [];
  }
  const types = Array.isArray(panels) ? panels.map((panel: { type?: unknown } | null) => String(panel?.type)) : [];
  const active = types.find(isKnown);
  return active ? { isOpen: true, active } : AT_FIRST;
}

/** In the shape that earlier versions read too. A board that is only there because of the objects is not what somebody chose, so the one of before is kept. */
export function writeTabs({ isOpen, active, isMoved }: PanelTabs): string {
  const type = isMoved ? 'dataset-stats' : active;
  return JSON.stringify(isOpen ? [{ id: type, type }] : []);
}
