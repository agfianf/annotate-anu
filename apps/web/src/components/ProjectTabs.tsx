/** The sections of a project. They are links, so each has an address and loads on hover. */

import { Link } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { BookOpen, Image, Layers, ListTodo, Settings, Sparkles } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

export type ProjectTabId = 'readme' | 'tasks' | 'configuration' | 'versions' | 'explore' | 'auto-label';

const tabs: { id: ProjectTabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'readme', label: 'README', icon: BookOpen },
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'configuration', label: 'Configuration', icon: Settings },
  { id: 'versions', label: 'Versions', icon: Layers },
  { id: 'explore', label: 'Explore', icon: Image },
  { id: 'auto-label', label: 'Auto-label', icon: Sparkles },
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
    <nav aria-label="Project" className="flex gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-lg bg-tint/5 p-[3px] dark:bg-canvas">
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
              'flex h-8 shrink-0 items-center gap-[7px] whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition-colors focus-visible:-outline-offset-2 max-sm:flex-1 max-sm:justify-center max-sm:px-2',
              isActive ? 'bg-white text-brand-700 dark:bg-gray-200 shadow-sm' : 'text-gray-600 hover:bg-white/60 hover:text-gray-900'
            )}
          >
            <Icon className="hidden size-4 xl:block" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
