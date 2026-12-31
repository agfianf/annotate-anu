import { StateDot as Dot, type StateTone } from '@/components/ui/StateDot'
import type { RunStatus } from '@/lib/auto-label-client'
import type { ImportedState } from '@/lib/cvat-import-client'

const TONES: Record<RunStatus | ImportedState, StateTone> = {
  waiting: 'quiet',
  running: 'busy',
  working: 'busy',
  done: 'good',
  checked: 'good',
  imported: 'good',
  here: 'quiet',
  stopped: 'warning',
  failed: 'bad',
}

/** The state of an import or of a project in it. */
export const StateDot = ({ state, text, className }: { state: RunStatus | ImportedState; text: string; className?: string }) => (
  <Dot tone={TONES[state]} className={className}>
    {text}
  </Dot>
)
