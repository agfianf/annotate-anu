import { StateDot, type StateTone } from '@/components/ui/StateDot'
import { STATUS_NAMES } from '@/lib/auto-label'
import type { RunStatus } from '@/lib/auto-label-client'

const TONES: Record<RunStatus, StateTone> = { running: 'busy', waiting: 'quiet', done: 'good', stopped: 'warning', failed: 'bad' }

export const RunStatusBadge = ({ status }: { status: RunStatus }) => <StateDot tone={TONES[status]}>{STATUS_NAMES[status]}</StateDot>
