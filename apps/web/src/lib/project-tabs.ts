export type ProjectTabId = 'readme' | 'tasks' | 'configuration' | 'versions' | 'explore' | 'auto-label';

/** The sections of a project in the order of the work: what it is about, who does what, the images, the model, the result, and what it is made of. */
export const PROJECT_TABS: { id: ProjectTabId; label: string }[] = [
  { id: 'readme', label: 'README' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'explore', label: 'Explore' },
  { id: 'auto-label', label: 'Auto-label' },
  { id: 'versions', label: 'Versions' },
  { id: 'configuration', label: 'Configuration' },
];
