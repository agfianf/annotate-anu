import { ChevronRight } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

interface BreadcrumbNavProps {
  currentPath: string
  onNavigate: (path: string) => void
  className?: string
}

/** The way from the top folder to the open one. */
export function BreadcrumbNav({ currentPath, onNavigate, className }: BreadcrumbNavProps) {
  const parts = currentPath.split('/').filter(Boolean)
  const crumbs = [{ name: 'All files', path: '' }, ...parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))]

  return (
    <nav aria-label="Folder" className={cn('min-w-0 text-sm', className)}>
      <ol className="flex min-w-0 items-center gap-1">
        {crumbs.map(({ name, path }, index) => {
          const isLast = index === crumbs.length - 1
          return (
            <li key={path} className={cn('flex min-w-0 items-center gap-1', isLast ? 'shrink' : 'max-w-48 shrink-[4]', index === 0 && 'shrink-0')}>
              {index > 0 && <ChevronRight className="size-3.5 shrink-0 text-gray-500" />}
              <button
                type="button"
                title={name}
                aria-current={isLast ? 'location' : undefined}
                onClick={() => onNavigate(path)}
                className={cn('min-w-0 truncate rounded px-1 py-1', isLast ? 'font-semibold text-gray-900' : 'font-medium text-brand-700 hover:underline')}
              >
                {name}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
