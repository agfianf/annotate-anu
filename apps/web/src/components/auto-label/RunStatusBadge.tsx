import { STATUS_LOOK } from '@/lib/auto-label'
import type { RunStatus } from '@/lib/auto-label-client'
import { cn } from '@/lib/utils'

export const RunStatusBadge = ({ status }: { status: RunStatus }) => (
  <span className={cn('inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-xs font-medium', STATUS_LOOK[status].tone)}>{STATUS_LOOK[status].name}</span>
)
