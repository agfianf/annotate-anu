import type { ProjectDetail } from '@/lib/api-client'

/** What was typed and is not stored yet. */
export interface Draft {
  /** So many things were changed. */
  count: number
  /** Says whether it worked. What went wrong stands in the form then. */
  save: () => Promise<boolean>
  /** Set while it is being saved. */
  running: Promise<boolean> | null
}

export interface PartProps {
  project: ProjectDetail
  /** The chosen row, or `NEW`. */
  item: string | undefined
  /** `isDone` when nothing is left to ask about, such as after deleting. */
  onChoose: (item: string | undefined, isDone?: boolean) => void
  /** Called with what would be lost by leaving, or null. */
  onDraft: (draft: Draft | null) => void
  /** Loads the project again. */
  onChanged: () => void
}
