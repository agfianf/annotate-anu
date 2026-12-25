import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { selectionQuery, type ImageChoice } from '@/lib/auto-label-client'
import { plural } from '@/lib/format'
import { tasksQuery } from '@/lib/queries'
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
  if (isError) return <p className="py-1.5 pl-[38px] text-xs text-red-700">The tasks could not be loaded.</p>
  if (!tasks) return <p role="status" className="py-1.5 pl-[38px] text-xs text-gray-600">Loading the tasks</p>
  const shown = tasks.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()))
  return (
    <div className="ml-[38px] mr-[11px] mt-1 overflow-hidden rounded-lg border border-gray-200">
      {tasks.length > 6 && <input type="search" value={text} aria-label="Find a task" placeholder="Find a task" onChange={(event) => setText(event.target.value)} className="h-9 w-full border-b border-gray-200 bg-transparent px-3 text-sm text-gray-900 outline-none placeholder:text-gray-500 focus-visible:bg-brand-50" />}
      <ul className="max-h-[204px] overflow-y-auto">
        {shown.map(({ id, name, total_images }) => (
          <li key={id}>
            <label className="flex h-[34px] cursor-pointer items-center gap-2.5 px-3 text-[13px] text-gray-900 hover:bg-gray-50">
              <input type="checkbox" checked={ids.includes(id)} onChange={(event) => onChange(event.target.checked ? [...ids, id] : ids.filter((other) => other !== id))} className="size-4 shrink-0 accent-brand-600" />
              <span title={name} className="min-w-0 flex-1 truncate">{name}</span>
              <span className="text-xs tabular-nums text-gray-600">{total_images.toLocaleString()}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 py-2.5 text-xs text-gray-600">{tasks.length === 0 ? 'There are no tasks yet' : 'No task with that name'}</li>}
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
      <div role="radiogroup" aria-label="Images" className="-mx-[11px]">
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
      {left.length > 0 && <p className="mt-1 text-xs leading-[18px] text-gray-600">{left.join(' ')}</p>}
    </>
  )
}
