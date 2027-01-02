import { Choice } from '@/components/ui/Choice'
import { colouredOptions } from '@/lib/options'
import { cn } from '@/lib/utils'

export type ProjectLabels = ReadonlyArray<{ id: string; name: string; color: string }>

interface LabelPickerProps {
  labels: ProjectLabels
  value: string | undefined
  /** Who gets the label, for screen readers. */
  of: string
  onChange: (labelId: string) => void
  /** What the class becomes. */
  what?: 'label' | 'tag'
}

export function LabelPicker({ labels, value, of, onChange, what = 'label' }: LabelPickerProps) {
  const isKnown = labels.some(({ id }) => id === value)
  return <Choice label={`${what === 'tag' ? 'Tag' : 'Label'} for ${of}`} search={`Find a ${what}`} placeholder={what === 'tag' ? 'Tag' : 'Label'} value={value ?? ''} onChange={onChange} className={cn('w-36 shrink-0', !isKnown && 'border-amber-500')} options={colouredOptions(labels)} />
}
