import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RunStatusBadge } from '@/components/auto-label/RunStatusBadge'
import { outcomeText } from '@/lib/cvat-import'
import { cvatImportsQuery } from '@/lib/cvat-import-client'
import { formatRelativeTime } from '@/lib/format'

/** The latest checks and imports. Nothing while there are none. */
export function EarlierImports() {
  const { data } = useQuery(cvatImportsQuery)
  if (!data?.length) return null
  return (
    <section aria-labelledby="earlier-imports" className="surface overflow-hidden">
      <h2 id="earlier-imports" className="border-b border-gray-200 px-4 py-3 text-sm font-semibold text-gray-900">
        Earlier
      </h2>
      <ul className="divide-y divide-gray-200">
        {data.map((run) => (
          <li key={run.id}>
            <Link to="/dashboard/import-cvat" search={{ id: run.id }} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-gray-50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium leading-5 text-gray-900">
                  {run.is_check ? 'Check' : 'Import'} of {outcomeText(run)}
                </span>
                <span className="block truncate text-xs leading-4 text-gray-600">
                  {run.address} · {formatRelativeTime(run.created_at)}
                </span>
              </span>
              <RunStatusBadge status={run.status} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
