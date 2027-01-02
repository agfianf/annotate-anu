import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Choice } from '@/components/ui/Choice'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { TextField } from '@/components/ui/TextField'
import { describeError } from '@/lib/api-error'
import { useProjectRoles } from '@/hooks/useProjectRoles'
import { jobsQuery, projectsQuery, tasksQuery } from '@/lib/queries'
import { hasProjectRole } from '@/lib/roles'
import { statusDot, statusLabel } from '@/lib/status'
import { qcClient, type QCSession } from '@/lib/qc-client'
import { cn } from '@/lib/utils'

const MODES = [
  { id: 'instance', name: 'Whole images', detail: 'Judge one image after the other' },
  { id: 'roi', name: 'Crops by label', detail: 'Spot wrong labels in a grid of cut-outs' },
] as const

interface NewSessionDialogProps {
  projectId?: number
  onClose: () => void
  onCreated: (session: QCSession) => void
}

/** Starts a review of a project, or of one of its jobs. */
export function NewSessionDialog({ projectId: initialProjectId, onClose, onCreated }: NewSessionDialogProps) {
  const projects = useQuery(projectsQuery())
  const [chosenProject, setChosenProject] = useState(initialProjectId)
  const [taskId, setTaskId] = useState('')
  const [jobId, setJobId] = useState('')
  const [name, setName] = useState('')
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('instance')
  const [error, setError] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const projectId = chosenProject ?? projects.data?.[0]?.id
  const role = useProjectRoles(projectId === undefined ? [] : [projectId]).get(projectId ?? 0)
  const mayOnlyLook = role !== undefined && !hasProjectRole(role, 'annotator')
  const tasks = useQuery({ ...tasksQuery(projectId ?? 0), enabled: projectId !== undefined })
  const jobs = useQuery({ ...jobsQuery(taskId), enabled: taskId !== '' })

  const projectName = projects.data?.find((project) => project.id === projectId)?.name ?? ''
  const today = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const suggestedName = `${projectName}${jobId ? ` job ${jobId}` : ''}, ${today}`
  const loadError = projects.error ?? tasks.error ?? jobs.error

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (projectId === undefined) return
    if (taskId && !jobId) return setError('Choose a job of this task, or review the whole project.')
    setIsCreating(true)
    setError(null)
    try {
      onCreated(
        await qcClient.createSession({
          project_id: projectId,
          name: name.trim() || suggestedName,
          mode,
          job_id: jobId ? Number(jobId) : null,
        })
      )
    } catch (err) {
      setError(describeError(err))
      setIsCreating(false)
    }
  }

  const label = 'mb-1.5 block text-sm font-medium text-gray-800'
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="New review"
      maxWidth="lg"
      blocking={isCreating}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button type="submit" form="new-session" isLoading={isCreating} disabled={projectId === undefined || mayOnlyLook}>
            Start review
          </Button>
        </>
      }
    >
      <form id="new-session" onSubmit={create} className="-m-6 divide-y divide-rule *:px-6 *:py-5" noValidate>
        <div>
          <Choice
            isField
            autoFocus
            id="qc-project"
            label="Project"
            value={String(projectId ?? '')}
            placeholder={projects.error ? 'Could not load the projects' : !projects.data ? 'Loading' : projects.data.length === 0 ? 'You have no projects yet' : 'Choose a project'}
            onChange={(id) => {
              setChosenProject(Number(id))
              setTaskId('')
              setJobId('')
            }}
            aria-describedby={mayOnlyLook ? 'qc-project-note' : undefined}
            options={(projects.data ?? []).map(({ id, name }) => ({ value: String(id), name }))}
          />
          {mayOnlyLook && (
            <p id="qc-project-note" role="status" className="mt-1.5 text-sm text-amber-800">
              You are a viewer in this project, so you cannot start a review here. A maintainer can make you an annotator.
            </p>
          )}
        </div>
        <div className={cn('grid gap-4', taskId && 'sm:grid-cols-2')}>
          <div>
            <Choice
              isField
              id="qc-task"
              label="Images"
              value={taskId}
              onChange={(id) => {
                setTaskId(id)
                setJobId('')
                setError(null)
              }}
              options={[{ value: '', name: 'Everything in the project' }, ...(tasks.data ?? []).map(({ id, name }) => ({ value: String(id), name: `One job of ${name}` }))]}
            />
          </div>
          {taskId && (
            <div>
              <Choice
                isField
                id="qc-job"
                label="Job"
                placeholder={jobs.data ? 'Choose a job' : 'Loading'}
                empty={jobs.data ? 'This task has no jobs' : 'Loading'}
                value={jobId}
                onChange={(id) => {
                  setJobId(id)
                  setError(null)
                }}
                options={(jobs.data ?? []).map((job) => ({
                  value: String(job.id),
                  name: `#${job.id}, ${statusLabel(job.status).toLowerCase()}`,
                  detail: `${job.annotated_images} of ${job.total_images}`,
                  mark: <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', statusDot(job.status))} />,
                }))}
              />
            </div>
          )}
        </div>
        <fieldset className="min-w-0">
          <legend className={cn(label, 'float-left')}>Look at</legend>
          <div className="clear-both grid gap-px border border-(--control-line) bg-(--control-line) sm:grid-cols-2">
            {MODES.map((option) => (
              <label
                key={option.id}
                className={cn(
                  'relative cursor-pointer p-3 transition-colors has-[:focus-visible]:z-10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600',
                  mode === option.id ? 'bg-brand-50 ring-1 ring-brand-600' : 'bg-white hover:bg-band'
                )}
              >
                <input
                  type="radio"
                  name="qc-mode"
                  className="sr-only"
                  checked={mode === option.id}
                  onChange={() => setMode(option.id)}
                />
                <span className="type-name block text-gray-900">{option.name}</span>
                <span className="block text-xs text-gray-600">{option.detail}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <TextField label="Name" value={name} placeholder={suggestedName} onChange={(event) => setName(event.target.value)} />
        {(error || loadError) && (
          <p role="alert" className="text-sm text-red-700">
            {error ?? describeError(loadError)}
          </p>
        )}
      </form>
    </Modal>
  )
}
