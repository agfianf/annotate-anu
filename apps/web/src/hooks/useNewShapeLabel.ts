import { useState } from 'react'
import type { Label } from '../types/annotations'

const storageKey = (projectId: string) => `annotationLabel:${projectId}`

/** The label for new shapes: the one last chosen in the project, at first the one that was made first, which is the first in the list. */
export function useNewShapeLabel(labels: Label[], projectId: string) {
  const [chosen, setChosen] = useState<{ projectId: string; labelId: string } | null>(null)
  const labelId = chosen?.projectId === projectId ? chosen.labelId : localStorage.getItem(storageKey(projectId))
  const label = labels.find(({ id }) => id === labelId) ?? labels[0]
  return [label?.id ?? null, (id: string) => {
    setChosen({ projectId, labelId: id })
    localStorage.setItem(storageKey(projectId), id)
  }] as const
}
