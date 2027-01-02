/** The sections of a project. They are links, so each has an address and loads on hover. */

import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { tabClass } from '@/components/ui/tab-class';
import { PROJECT_TABS, type ProjectTabId } from '@/lib/project-tabs';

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
      {PROJECT_TABS.map(({ id, label }) => {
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
