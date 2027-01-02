import { Choice } from '@/components/ui/Choice'
import type { ProjectDetail } from '@/lib/api-client'
import { colouredOptions } from '@/lib/options'
import { cn } from '@/lib/utils'

export type ProjectLabels = ProjectDetail['labels']

interface LabelPickerProps {
  labels: ProjectLabels
  value: string | undefined
  /** Who gets the label, for screen readers. */
  of: string
  onChange: (labelId: string) => void
}

export function LabelPicker({ labels, value, of, onChange }: LabelPickerProps) {
  const isKnown = labels.some(({ id }) => id === value)
  return <Choice label={`Label for ${of}`} search="Find a label" placeholder="Label" value={value ?? ''} onChange={onChange} className={cn('w-36 shrink-0', !isKnown && 'border-amber-500')} options={colouredOptions(labels)} />
}
