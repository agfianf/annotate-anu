/** The sections of a project. They are links, so each has an address and loads on hover. */

import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { BookOpen, History, Image, ListTodo, Settings } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

export type ProjectTabId = 'readme' | 'tasks' | 'configuration' | 'history' | 'explore';

const tabs: { id: ProjectTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'readme', label: 'README', icon: BookOpen },
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'configuration', label: 'Configuration', icon: Settings },
  { id: 'history', label: 'History', icon: History },
  { id: 'explore', label: 'Explore', icon: Image },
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
    <nav aria-label="Project" className="flex gap-1 overflow-x-auto rounded-xl bg-gray-900/5 p-1">
      {tabs.map(({ id, label, icon: Icon }) => {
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
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:-outline-offset-2 sm:px-4',
              isActive ? 'bg-white text-emerald-700 shadow-sm' : 'text-gray-600 hover:bg-white/60 hover:text-gray-900'
            )}
          >
            <Icon className="hidden h-4 w-4 sm:block" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
