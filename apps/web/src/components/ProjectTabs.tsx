/** The sections of a project. They are links, so each has an address and loads on hover. */

import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { tabClass } from '@/components/ui/tab-class';

export type ProjectTabId = 'readme' | 'tasks' | 'configuration' | 'versions' | 'explore' | 'auto-label';

/** In the order of the work: what it is about, who does what, the images, the model, the result, and what it is made of. */
const tabs: { id: ProjectTabId; label: string }[] = [
  { id: 'readme', label: 'README' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'explore', label: 'Explore' },
  { id: 'auto-label', label: 'Auto-label' },
  { id: 'versions', label: 'Versions' },
  { id: 'configuration', label: 'Configuration' },
];

interface ProjectTabsProps {
  projectId: string;
  activeTab: ProjectTabId;
  /** Called on hover and focus, to load the section's code and data ahead of the click. */
  onIntent?: (tab: ProjectTabId) => void;
}

export default function ProjectTabs({ projectId, activeTab, onIntent }: ProjectTabsProps) {
  const activeRef = useRef<HTMLAnchorElement>(null);

  // On a phone the bar scrolls sideways; keep the open section in sight.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  return (
    <nav aria-label="Project" className="flex h-full gap-5 overflow-x-auto [scrollbar-width:none] max-lg:h-9 [&::-webkit-scrollbar]:hidden">
      {tabs.map(({ id, label }) => {
        const isActive = activeTab === id;
        return (
          <Link
            key={id}
            ref={isActive ? activeRef : undefined}
            to="/dashboard/projects/$projectId"
            params={{ projectId }}
            search={{ tab: id }}
            aria-current={isActive ? 'page' : undefined}
            onMouseEnter={() => onIntent?.(id)}
            onFocus={() => onIntent?.(id)}
            className={tabClass(isActive)}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
