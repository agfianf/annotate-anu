import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { selectionQuery, type ImageChoice } from '@/lib/auto-label-client'
import { plural } from '@/lib/format'
import { tasksQuery } from '@/lib/queries'
import { SearchField } from '@/components/ui/SearchField'
import { Radio } from './Radio'

interface ImagesChoiceProps {
  projectId: number
  value: ImageChoice
  /** What was chosen in Explore, if the way led from there. */
  fromExplore: ImageChoice | undefined
  onChange: (choice: ImageChoice) => void
}

const ALL: ImageChoice = { which: 'all' }
const UNLABELLED: ImageChoice = { which: 'unlabelled' }

function Tasks({ projectId, ids, onChange }: { projectId: number; ids: number[]; onChange: (ids: number[]) => void }) {
  const { data: tasks, isError } = useQuery(tasksQuery(projectId))
  const [text, setText] = useState('')
  if (isError) return <p className="ml-10 py-2 text-sm text-red-700">The tasks could not be loaded.</p>
  if (!tasks) return <p role="status" className="ml-10 py-2 text-sm text-gray-600">Loading the tasks</p>
  const shown = tasks.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()))
  return (
    <div className="mb-2 ml-10 mr-3 mt-1">
      {tasks.length > 6 && <SearchField label="Find a task" value={text} onChange={setText} className="mb-2 block w-full" />}
      <ul className="max-h-[204px] divide-y divide-rule overflow-y-auto border-y border-rule">
        {shown.map(({ id, name, total_images }) => (
          <li key={id}>
            <label className="flex h-10 cursor-pointer items-center gap-3 pr-3 text-sm text-gray-900 transition-colors hover:bg-band">
              <input type="checkbox" checked={ids.includes(id)} onChange={(event) => onChange(event.target.checked ? [...ids, id] : ids.filter((other) => other !== id))} className="size-4 shrink-0 accent-brand-600" />
              <span title={name} className="min-w-0 flex-1 truncate">{name}</span>
              <span className="type-figure">{total_images.toLocaleString()}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="py-2.5 text-sm text-gray-600">{tasks.length === 0 ? 'There are no tasks yet' : 'No task with that name'}</li>}
      </ul>
    </div>
  )
}

export function ImagesChoice({ projectId, value, fromExplore, onChange }: ImagesChoiceProps) {
  const unlabelled = useQuery(selectionQuery(projectId, UNLABELLED))
  const all = useQuery(selectionQuery(projectId, ALL))
  const explored = useQuery({ ...selectionQuery(projectId, fromExplore ?? ALL), enabled: !!fromExplore })
  // Kept while another choice is looked at
  const [taskIds, setTaskIds] = useState(value.which === 'tasks' ? (value.task_ids ?? []) : [])
  const chosenTasks = useQuery(selectionQuery(projectId, { which: 'tasks', task_ids: taskIds }))
  const isTasks = value.which === 'tasks'
  const current = { unlabelled, all, chosen: explored, tasks: chosenTasks }[value.which].data
  const left = isTasks && taskIds.length === 0 ? [] : [
    current?.in_no_task ? `${plural(current.in_no_task, 'image')} ${current.in_no_task === 1 ? 'is' : 'are'} in no task yet, so ${current.in_no_task === 1 ? 'it is' : 'they are'} left out.` : '',
    current?.in_approved_jobs ? `${plural(current.in_approved_jobs, 'image')} in approved jobs ${current.in_approved_jobs === 1 ? 'stays as it is' : 'stay as they are'}.` : '',
  ].filter(Boolean)

  return (
    <>
      <div role="radiogroup" aria-label="Images" className="-mx-3">
        {fromExplore && <Radio name="auto-label-images" checked={value.which === 'chosen'} title="From Explore" detail="Those you chose or filtered there" note={explored.data?.count.toLocaleString()} onChange={() => onChange(fromExplore)} />}
        <Radio name="auto-label-images" checked={value.which === 'unlabelled'} title="Without labels" detail="In any task" note={unlabelled.data?.count.toLocaleString()} onChange={() => onChange(UNLABELLED)} />
        <Radio name="auto-label-images" checked={value.which === 'all'} title="All of them" detail="Labels that are there stay as they are" note={all.data?.count.toLocaleString()} onChange={() => onChange(ALL)} />
        <Radio name="auto-label-images" checked={isTasks} title="Some tasks" detail={isTasks && taskIds.length > 0 ? plural(taskIds.length, 'task') : 'Choose which'} note={isTasks && taskIds.length > 0 ? chosenTasks.data?.count.toLocaleString() : undefined} onChange={() => onChange({ which: 'tasks', task_ids: taskIds })} />
        {isTasks && (
          <Tasks
            projectId={projectId}
            ids={taskIds}
            onChange={(ids) => {
              setTaskIds(ids)
              onChange({ which: 'tasks', task_ids: ids })
            }}
          />
        )}
      </div>
      {left.length > 0 && <p className="mt-2 text-xs text-gray-600">{left.join(' ')}</p>}
    </>
  )
}
