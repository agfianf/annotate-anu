import { Link } from '@tanstack/react-router'
import { SlidersHorizontal, Tag, Users } from '@/components/ui/icons'
import type { ProjectDetail } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import type { ConfigPart } from './config-logic'

/** The parts of the configuration, one of which is open. On a narrow window they stand in a row above it. */
export function ConfigNav({ project, part }: { project: ProjectDetail; part: ConfigPart }) {
  const parts = [
    { id: 'labels', name: 'Labels', icon: Tag, count: project.labels.length },
    { id: 'members', name: 'Members', icon: Users, count: project.member_count },
    { id: 'settings', name: 'Settings', icon: SlidersHorizontal, count: undefined },
  ] as const
  return (
    <nav aria-label="Configuration" className="flex gap-1 overflow-x-auto border-b border-gray-200 bg-white px-3 py-2 lg:w-[200px] lg:shrink-0 lg:flex-col lg:gap-0.5 lg:overflow-x-visible lg:border-b-0 lg:border-r lg:px-2.5 lg:py-3">
      {parts.map(({ id, name, icon: Icon, count }) => (
        <Link
          key={id}
          to="/dashboard/projects/$projectId"
          params={{ projectId: String(project.id) }}
          search={{ tab: 'configuration', part: id }}
          aria-current={id === part ? 'page' : undefined}
          className={cn(
            'flex h-[38px] shrink-0 items-center gap-2.5 rounded-lg px-[11px] text-sm transition-colors focus-visible:-outline-offset-2 max-lg:flex-1 max-lg:justify-center max-lg:gap-1.5',
            id === part ? 'bg-brand-50 font-semibold text-brand-900' : 'font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900'
          )}
        >
          <Icon className="size-4 shrink-0" />
          <span className="lg:flex-1">{name}</span>
          {count !== undefined && <span className="text-xs tabular-nums">{count.toLocaleString()}</span>}
        </Link>
      ))}
    </nav>
  )
}
