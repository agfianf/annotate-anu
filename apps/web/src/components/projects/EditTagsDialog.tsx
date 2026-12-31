import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Plus } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { TagInput } from '@/components/ui/TagInput'
import type { Project } from '@/lib/api-client'
import { isSameTag, tagsOf } from './projectList'

/** As on the server. */
const MOST = 10
const LONGEST = 40
const SUGGESTIONS = 12

interface EditTagsDialogProps {
  project: Project | null
  /** All of them: the tags of the others are there to choose from. */
  projects: Project[]
  onClose: () => void
  /** Says whether they were saved. */
  onSave: (project: Project, tags: string[]) => Promise<boolean>
}

/** Gives a project its tags. They are the same for everybody who sees the project. */
export function EditTagsDialog({ project, ...props }: EditTagsDialogProps) {
  // The last one stays while the dialog closes
  const [shown, setShown] = useState(project)
  if (project && project !== shown) setShown(project)
  return shown && <TagsForm key={shown.id} isOpen={project !== null} project={shown} {...props} />
}

function TagsForm({ isOpen, project, projects, onClose, onSave }: Omit<EditTagsDialogProps, 'project'> & { isOpen: boolean; project: Project }) {
  const [tags, setTags] = useState(project.tags ?? [])
  const [wasOpen, setWasOpen] = useState(isOpen)
  const [isSaving, setIsSaving] = useState(false)
  /** A new number empties the field. */
  const [picks, setPicks] = useState(0)
  const field = useRef<HTMLDivElement>(null)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setTags(project.tags ?? [])
  }
  const problem = tags.length > MOST ? `A project has at most ${MOST} tags.` : tags.some((tag) => tag.length > LONGEST) ? `A tag has at most ${LONGEST} characters.` : null
  // Without its own, or the capitals of a tag that only it has could never be changed
  const known = tagsOf(projects.filter(({ id }) => id !== project.id)).map(({ tag }) => tag)
  const free = known.filter((tag) => !tags.some((own) => isSameTag(own, tag))).slice(0, SUGGESTIONS)

  /** A tag that another project has is written as it is there, and none comes twice. */
  const change = (next: string[]) => {
    const named = next.map((tag) => known.find((other) => isSameTag(other, tag)) ?? tag)
    setTags(named.filter((tag, index) => named.findIndex((other) => isSameTag(other, tag)) === index))
  }

  // The suggestion that was pressed is gone, so typing goes on in the field
  useEffect(() => {
    if (picks > 0) field.current?.querySelector('input')?.focus()
  }, [picks])

  const save = async () => {
    setIsSaving(true)
    const isDone = await onSave(project, tags)
    setIsSaving(false)
    if (isDone) onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Edit tags"
      description={project.name}
      maxWidth="md"
      blocking={isSaving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} isLoading={isSaving} disabled={problem !== null}>
            Save tags
          </Button>
        </>
      }
    >
      <div ref={field}>
        <TagInput key={picks} value={tags} onChange={change} placeholder="Type a tag and press Enter" aria-label={`Tags of ${project.name}`} />
      </div>
      {problem ? (
        <p role="alert" className="mt-1.5 text-sm text-red-700">
          {problem}
        </p>
      ) : (
        <p className="mt-1.5 text-sm text-gray-600">Everybody in the project sees these tags and can filter by them.</p>
      )}
      {free.length > 0 && (
        <div className="-mx-6 mt-6 border-t border-rule px-6 pt-5">
          <h3 id="known-tags" className="mb-2 text-sm font-medium text-gray-800">
            Used on other projects
          </h3>
          <ul aria-labelledby="known-tags" className="flex flex-wrap gap-1.5">
            {free.map((tag) => (
              <li key={tag} className="flex max-w-full">
                <button
                  type="button"
                  // The field keeps the focus: when it loses it, it takes what was typed so far as a tag
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    change([...tags, tag])
                    setPicks(picks + 1)
                  }}
                  className="flex h-7 min-w-0 items-center gap-1 rounded-xs border border-rule px-2 text-sm text-gray-700 transition-colors hover:border-brand-500 hover:text-brand-700"
                >
                  <Plus className="size-3.5 shrink-0" />
                  <span className="truncate">{tag}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}
