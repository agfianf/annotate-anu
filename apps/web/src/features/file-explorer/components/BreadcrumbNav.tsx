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
      <ol className="flex min-w-0 flex-wrap items-center gap-x-2">
        {crumbs.map(({ name, path }, index) => {
          const isLast = index === crumbs.length - 1
          return (
            <li key={path} className={cn('flex min-w-0 items-center gap-2', isLast ? 'max-w-full' : 'max-w-48 shrink-[4]', index === 0 && 'shrink-0')}>
              {index > 0 && (
                <span aria-hidden="true" className="text-gray-500">
                  /
                </span>
              )}
              <button
                type="button"
                title={name}
                aria-current={isLast ? 'location' : undefined}
                onClick={() => onNavigate(path)}
                className={cn('min-w-0 truncate rounded-xs py-1', isLast ? 'font-semibold text-gray-900' : 'text-gray-600 hover:text-gray-900 hover:underline')}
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
