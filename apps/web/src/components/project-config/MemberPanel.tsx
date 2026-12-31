import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { ListGroup } from '@/components/ui/ListGroup'
import { Preview } from '@/components/ui/Preview'
import type { ProjectMember } from '@/lib/api-client'
import { plural } from '@/lib/format'
import { previewsQuery } from '@/lib/previews'
import type { MemberOverview } from '@/lib/project-config'
import { cn } from '@/lib/utils'
import { firstName, limitText, memberName, roleName, ROLES } from './config-logic'
import { ConfigPanel } from './ConfigPanel'
import { RoleChoice } from './RoleChoice'

interface MemberPanelProps {
  member: ProjectMember
  isSelf: boolean
  isOwner: boolean
  canManage: boolean
  overview: MemberOverview | undefined
  isCounting: boolean
  onRoleChange: (role: string) => void
  onRemove: () => void
  onClose: () => void
}

/** One person in the project: what they may do and the jobs they still have. */
export function MemberPanel({ member, isSelf, isOwner, canManage, overview, isCounting, onRoleChange, onRemove, onClose }: MemberPanelProps) {
  const name = memberName(member)
  const limit = limitText(member)
  const mayChange = canManage && !isOwner
  const [passing, setPassing] = useState<string | null>(null)
  const waiting = useRef<{ timer: number; save: () => void } | null>(null)
  const saveNow = () => {
    if (!waiting.current) return
    clearTimeout(waiting.current.timer)
    waiting.current.save()
  }
  /** The arrow keys go through the roles one by one. Only the one where they stop counts. */
  const chooseRole = (role: string, isByKey: boolean) => {
    clearTimeout(waiting.current?.timer)
    const save = () => {
      waiting.current = null
      setPassing(null)
      onRoleChange(role)
    }
    if (!isByKey) return save()
    setPassing(role)
    waiting.current = { timer: window.setTimeout(save, 800), save }
  }
  const leave = useRef(saveNow)
  useEffect(() => {
    leave.current = saveNow
  })
  useEffect(() => () => leave.current(), [])

  const heading = isSelf ? 'What you may do here' : `What ${firstName(name)} may do here`

  return (
    <ConfigPanel
      label={name}
      title={
        <>
          <Avatar name={name} className="font-sans" />
          <span title={name} className="line-clamp-2 min-w-0 whitespace-normal leading-5 wrap-anywhere">
            {name}
          </span>
        </>
      }
      onClose={onClose}
      footer={
        mayChange && (
          <Button variant="ghost" className="-ml-4 text-red-700 hover:bg-red-50 hover:text-red-700" onClick={onRemove}>
            {isSelf ? 'Leave the project' : 'Remove from project'}
          </Button>
        )
      }
    >
      {mayChange ? (
        <RoleChoice legend={heading} value={passing ?? member.role} onChange={chooseRole} />
      ) : (
        <div className="px-6 py-4">
          <h3 className="type-name text-gray-900">{heading}</h3>
          <p className="mt-2 text-sm font-medium text-gray-900">{roleName(isOwner ? 'owner' : member.role)}</p>
          <p className="text-xs text-gray-600">{isOwner ? 'Manages everything, members included' : ROLES.find(({ id }) => id === member.role)?.detail}</p>
        </div>
      )}
      {limit && !isOwner && <p className={cn('px-6 pb-4 text-xs text-gray-600', mayChange && 'pt-4')}>{limit}</p>}
      {(overview || isCounting) && (
        <ListGroup title="Open jobs" className="[&>h2]:px-6" count={overview?.open_job_count}>
          {!overview ? (
            <div role="status" aria-label="Loading the open jobs" className="flex h-[66px] items-center gap-3 border-b border-rule px-6">
              <span className="skeleton h-11 w-[60px]" />
              <span className="skeleton h-4 w-32" />
            </div>
          ) : (
            <Jobs overview={overview} name={name} />
          )}
        </ListGroup>
      )}
    </ConfigPanel>
  )
}

function Jobs({ overview, name }: { overview: MemberOverview; name: string }) {
  const { jobs, open_job_count: count } = overview
  const ids = useMemo(() => jobs.map(({ id }) => Number(id)), [jobs])
  const { data: pictures, isError } = useQuery(previewsQuery('jobs', ids, 1))
  if (count === 0) return <p className="border-b border-rule px-6 py-3 text-xs text-gray-600">Nothing to do at the moment.</p>
  return (
    <ul aria-label={`Open jobs of ${name}`}>
      {jobs.map((job) => (
        <li key={job.id} className="flex min-h-[66px] items-center gap-3 border-b border-rule px-6 py-2">
          {!isError && <Preview size="1x" picture={pictures ? (pictures[job.id]?.[0] ?? null) : undefined} className="h-11 w-[60px] shrink-0 rounded-xs [&_polygon]:[fill-opacity:0.12] [&_g]:[stroke-width:1]" />}
          <div className="min-w-0 flex-1">
            <p title={`${job.task_name}, job #${job.id}`} className="flex text-sm font-medium text-gray-900">
              <span className="truncate">{job.task_name}</span>
              <span className="shrink-0">, job #{job.id}</span>
            </p>
            <p className="type-figure mt-0.5 text-gray-900">
              {job.annotated_images.toLocaleString()} <span className="text-gray-600">/ {job.total_images.toLocaleString()}</span>
              <span className="sr-only"> images done</span>
            </p>
          </div>
          <Link to="/annotation" search={{ jobId: String(job.id) }} aria-label={`Open job ${job.id}`} className={buttonVariants({ variant: 'open', size: 'sm' })}>
            Open
          </Link>
        </li>
      ))}
      {count > jobs.length && <li className="border-b border-rule px-6 py-3 text-xs text-gray-600">And {plural(count - jobs.length, 'more job', 'more jobs')}</li>}
    </ul>
  )
}
