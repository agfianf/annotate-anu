import { useMemo } from 'react'
import { flushSync } from 'react-dom'
import { Floating } from '@/components/ui/Floating'
import { OptionList } from '@/components/ui/OptionList'
import type { Annotation, Label } from '@/types/annotations'

interface LabelMenuProps {
  labels: readonly Pick<Label, 'id' | 'name' | 'color'>[]
  selectedLabelId: string | null
  /** Those of the image on screen, which are counted. */
  annotations: Annotation[]
  anchor: HTMLElement
  /** Without the number keys, which only the annotation page has. */
  hasNoKeys?: boolean
  /** On the right of the button instead of below it. */
  isBeside?: boolean
  /** What the label is for, above the search. */
  title?: string
  onSelect: (labelId: string) => void
  onClose: () => void
}

/** All labels, with a search, how often each is on this image, and the number keys. */
export function LabelMenu({ labels, selectedLabelId, annotations, anchor, hasNoKeys, isBeside = false, title, onSelect, onClose }: LabelMenuProps) {
  const options = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { labelId } of annotations) counts.set(labelId, (counts.get(labelId) ?? 0) + 1)
    return labels.map(({ id, name, color }, i) => ({ value: id, name, color, detail: counts.get(id)?.toLocaleString(), shortcut: i < 9 ? String(i + 1) : undefined }))
  }, [labels, annotations])
  return (
    <Floating anchor={anchor} onClose={onClose} side={isBeside ? 'right' : 'below'} wants={isBeside ? 360 : undefined} isStill className="w-70">
      <OptionList
        label="Labels" search="Find a label" title={title} options={options} chosen={selectedLabelId} hasKeys={!hasNoKeys} empty="This project has no labels" onClose={onClose}
        onChoose={labelId => {
          onSelect(labelId)
          flushSync(onClose)
          // Closing gave the focus back to the button. The canvas and the shortcuts get the keys instead, as after every choice.
          anchor.blur()
        }}
      />
    </Floating>
  )
}
