import { useRef, useState } from 'react'
import { LabelMenu } from '@/components/annotation/LabelMenu'
import { ChevronDown } from '@/components/ui/icons'
import { SoftTag } from '@/components/ui/SoftTag'
import type { ProjectDetail } from '@/lib/api-client'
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
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const label = labels.find(({ id }) => id === value)
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={anchor !== null}
        aria-label={`Label for ${of}: ${label?.name ?? 'none yet'}`}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn('flex h-[34px] w-32 shrink-0 items-center justify-between gap-1 rounded-lg border bg-white px-2 transition-colors hover:border-brand-300', label ? 'border-gray-300' : 'border-amber-500')}
      >
        {label ? <SoftTag name={label.name} color={label.color} title={label.name} className="min-w-0" /> : <span className="text-[13px] text-gray-600">Label</span>}
        <ChevronDown className="size-3.5 shrink-0 text-gray-600" />
      </button>
      {anchor && (
        <LabelMenu
          labels={labels as never}
          selectedLabelId={value ?? null}
          annotations={[]}
          anchor={anchor}
          hasNoKeys
          onSelect={(labelId) => {
            onChange(labelId)
            // Choosing takes the focus away, which is right on the annotation page only
            setTimeout(() => button.current?.focus({ preventScroll: true }))
          }}
          onClose={() => setAnchor(null)}
        />
      )}
    </>
  )
}
