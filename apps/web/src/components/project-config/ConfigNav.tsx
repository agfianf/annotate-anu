import { Link } from '@tanstack/react-router'
import type { ProjectDetail } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type { ConfigPart } from './config-logic'

/** The parts of the configuration, one of which is open. On a narrow window they stand in a row above it, as tabs. */
export function ConfigNav({ project, part }: { project: ProjectDetail; part: ConfigPart }) {
  const parts = [
    { id: 'labels', name: 'Labels', count: project.labels.length },
    { id: 'members', name: 'Members', count: project.member_count },
    { id: 'models', name: 'Models', count: undefined },
    { id: 'settings', name: 'Settings', count: undefined },
  ] as const
  return (
    <nav aria-label="Configuration" className="flex h-10 gap-5 overflow-x-auto border-b border-rule bg-white px-4 sm:px-6 lg:h-auto lg:w-54 lg:shrink-0 lg:flex-col lg:gap-0 lg:overflow-x-visible lg:border-b-0 lg:border-r lg:px-0 lg:pt-1.5">
      {parts.map(({ id, name, count }) => (
        <Link
          key={id}
          to="/dashboard/projects/$projectId"
          params={{ projectId: String(project.id) }}
          search={{ tab: 'configuration', part: id }}
          aria-current={id === part ? 'page' : undefined}
          className={cn(
            'flex shrink-0 items-center gap-2 text-sm transition-colors focus-visible:-outline-offset-2 max-lg:border-b-2 max-lg:pt-0.5 lg:h-10 lg:px-6',
            id === part ? 'font-semibold text-gray-900 max-lg:border-brand-500 lg:bg-brand-50' : 'font-medium text-gray-600 hover:text-gray-900 max-lg:border-transparent lg:hover:bg-band'
          )}
        >
          <span className="lg:flex-1">{name}</span>
          {count !== undefined && <span className="type-figure text-gray-600">{count.toLocaleString()}</span>}
        </Link>
      ))}
    </nav>
  )
}
