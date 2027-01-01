/** The name of a project in a box, as if a model had just found it on the page, and the path from there to a page below: a line with a point for each step, drawn out of the box. */

import { Link } from '@tanstack/react-router';
import { useEffect, useState, type CSSProperties } from 'react';
import type { ProjectTabId } from '@/components/ProjectTabs';
import { cn } from '@/lib/utils';
import './project-path.css';
import { colorsOf } from './shape';

/** The project whose box was on the page last, and when it went away: never, while it is there. */
let last = { id: 0, leftAt: 0 };

/** Whether the project was opened just now. From one of its pages to the next the box stays as it is. */
function useIsFound(id: number) {
  const [isFound] = useState(() => last.id !== id || Date.now() - last.leftAt > 1000);
  useEffect(() => {
    // The next page is drawn before this one goes away
    last = { id, leftAt: Infinity };
    return () => {
      last = { id, leftAt: Date.now() };
    };
  }, [id]);
  return isFound;
}

const colorOf = (id: number) => {
  const { light, dark } = colorsOf(id);
  return { '--box-light': light, '--box-dark': dark } as CSSProperties;
};

/** Give it the id of the project as its key, so that the next project gets a box of its own. */
export function ProjectName({ id, name, className }: { id: number; name: string; className?: string }) {
  const isFound = useIsFound(id);
  return (
    <span title={name} className={cn('project-box', isFound && 'is-found', className)} style={colorOf(id)}>
      <span className="block truncate">{name}</span>
    </span>
  );
}

interface ProjectPathProps {
  /** Missing while it loads. */
  project: { id: number; name: string } | undefined;
  /** The part of the project that the page belongs to: a tab of it, or one of its tasks. */
  section: { name: string } & ({ tab: ProjectTabId } | { taskId: string });
}

const sectionClass = 'mx-2 min-w-0 truncate rounded-xs text-xs font-medium text-gray-600 transition-colors hover:text-gray-900 lg:text-sm';

export function ProjectPath({ project, section }: ProjectPathProps) {
  if (!project) return <span className="skeleton block h-4 w-40 max-lg:h-3" />;
  const params = { projectId: String(project.id) };
  return (
    <nav key={project.id} aria-label="Path" style={colorOf(project.id)} className={cn('project-path flex min-w-0 items-center max-lg:mb-1', 'tab' in section && 'lg:shrink-0')}>
      <Link to="/dashboard/projects/$projectId" params={params} className="flex min-w-0 rounded-xs text-xs text-gray-900 lg:type-finding">
        <ProjectName id={project.id} name={project.name} className="max-w-40 xl:max-w-64" />
      </Link>
      <span aria-hidden="true" className="project-path-line" />
      {'tab' in section ? (
        <Link to="/dashboard/projects/$projectId" params={params} search={{ tab: section.tab }} className={cn(sectionClass, 'shrink-0')}>
          {section.name}
        </Link>
      ) : (
        <Link to="/dashboard/projects/$projectId/tasks/$taskId" params={{ ...params, taskId: section.taskId }} title={section.name} className={cn(sectionClass, 'max-w-40 xl:max-w-64')}>
          {section.name}
        </Link>
      )}
      <span aria-hidden="true" className="project-path-line" />
    </nav>
  );
}
