import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { buttonVariants } from '@/components/ui/button-variants'
import { PanelStrip, rowClass } from '@/components/ui/Panel'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { STATUS_NAMES } from '@/lib/auto-label'
import { cvatImportsQuery, type CvatImport } from '@/lib/cvat-import-client'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { shortAddress } from './address'
import { StateDot } from './StateDot'

const GRID = 'grid grid-cols-[minmax(0,1fr)_88px] gap-x-6 gap-y-1 sm:grid-cols-[minmax(0,1fr)_120px_88px] lg:grid-cols-[minmax(0,1fr)_120px_260px_96px_88px]'

/** The latest checks and imports. Nothing while there are none. */
export function EarlierImports() {
  const { data } = useQuery(cvatImportsQuery)
  if (!data?.length) return null
  return (
    <section aria-labelledby="earlier-imports" className="border-t border-rule">
      <PanelStrip className={cn(GRID, 'type-column text-gray-600')}>
        <h2 id="earlier-imports">Earlier imports</h2>
        <span className="max-sm:hidden">State</span>
        <span className="max-lg:hidden">Projects done</span>
        <span className="max-lg:hidden">Started</span>
      </PanelStrip>
      <ul>
        {data.map((run) => (
          <EarlierImport key={run.id} run={run} />
        ))}
      </ul>
    </section>
  )
}

function EarlierImport({ run }: { run: CvatImport }) {
  const { states, project_count: total } = run
  const name = `${run.is_check ? 'Check of' : 'Import from'} ${shortAddress(run.address)}`
  // What went well stands in a column of its own
  const rest = [states.here && `${states.here} here already`, states.failed && `${states.failed} failed`, states.stopped && `${states.stopped} stopped`].filter(Boolean).join(', ')
  return (
    <li className={cn(rowClass, GRID, 'relative transition-colors last:border-b')}>
      <span className="min-w-0">
        <span title={run.address} className="type-name block truncate text-gray-900">
          {name}
        </span>
        {rest && <span className="block truncate text-xs text-gray-600">{rest}</span>}
      </span>
      <StateDot state={run.status} text={STATUS_NAMES[run.status]} className="max-sm:col-start-1" />
      <ProgressLine done={(states.checked ?? 0) + (states.imported ?? 0) + (states.here ?? 0)} total={total} className="max-lg:hidden" />
      <span className="type-figure text-gray-600 max-lg:hidden">{formatRelativeTime(run.created_at)}</span>
      {/* The link covers the row */}
      <Link
        to="/dashboard/import-cvat"
        search={{ id: run.id }}
        aria-label={`Open: ${name}, ${formatRelativeTime(run.created_at)}`}
        className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'after:absolute after:inset-0 active:scale-100 max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1')}
      >
        Open
      </Link>
    </li>
  )
}
