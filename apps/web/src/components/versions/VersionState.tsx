import type { DatasetVersion } from '@/lib/dataset-versions-client'
import { StateDot } from '@/components/ui/StateDot'

const LOOKS = {
  frozen: { name: 'Ready', tone: 'good' },
  freezing: { name: 'Making files', tone: 'busy' },
  failed: { name: 'Failed', tone: 'bad' },
} as const

export const VersionState = ({ state }: Pick<DatasetVersion, 'state'>) => <StateDot tone={LOOKS[state].tone}>{LOOKS[state].name}</StateDot>
