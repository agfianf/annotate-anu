import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useDeferredValue, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/button'
import { Search, Trash2, UserPlus, Users } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { useAuth } from '@/contexts/AuthContext'
import { membersApi, type ProjectMember } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { changeMemberRole, membersOverviewQuery, type MemberOverview } from '@/lib/project-config'
import { membersQuery } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { AddMemberPanel } from './AddMemberPanel'
import { memberName, NEW, openJobsText, ownChangeText, roleName, ROLES, shownMembers } from './config-logic'
import { RowsSkeleton } from './ConfigSkeleton'
import { Choice, HeaderAction, ListBar, ListFrame, ListHead, RowName } from './ListParts'
import { SearchField } from '@/components/ui/SearchField'
import { MemberPanel } from './MemberPanel'
import { RowMenu } from './RowMenu'
import { focusRow, neighbourOf, onRowClicked, rowClass } from './rows'
import type { PartProps } from './types'

/** Without the numbers of the jobs their column is left out. */
const COLUMNS = {
  full: '@min-[520px]:grid-cols-[minmax(0,1fr)_144px_minmax(0,160px)_40px] @min-[720px]:grid-cols-[minmax(0,1fr)_176px_260px_64px]',
  bare: '@min-[520px]:grid-cols-[minmax(0,1fr)_176px_64px]',
}

type Pending = { member: ProjectMember; role?: string }

export function MembersPart({ project, item, onChoose, onChanged }: PartProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { user } = useAuth()
  const addButton = useRef<HTMLButtonElement>(null)
  const [text, setText] = useState('')
  const [toRemove, setToRemove] = useState<Pending | null>(null)
  const [ownRole, setOwnRole] = useState<Pending | null>(null)
  const { data: members, error, isFetching, refetch } = useQuery(membersQuery(project.id))
  const overviewQuery = useQuery(membersOverviewQuery(project.id))
  const appliedText = useDeferredValue(text)

  // The server lets only the owner and admins change who belongs to a project.
  const canManage = project.user_role === 'owner'
  const isAdmin = user?.role === 'admin'
  const isOwner = (member: ProjectMember) => member.role === 'owner' || member.user_id === project.owner_id
  const isCounting = overviewQuery.isPending
  const overview = overviewQuery.data?.size ? overviewQuery.data : undefined
  const layout = isCounting || overview ? 'full' : 'bare'

  const shown = shownMembers(members ?? [], appliedText, isOwner)
  const isAdding = item === NEW && canManage
  const chosen = isAdding ? undefined : members?.find(({ id }) => id === item)

  const close = useCallback(() => {
    focusRow(item, addButton.current)
    onChoose(undefined)
  }, [item, onChoose])

  const reload = () => {
    onChanged()
    for (const queryKey of [membersQuery(project.id).queryKey, membersOverviewQuery(project.id).queryKey, ['available-users', project.id], ['projects']]) void queryClient.invalidateQueries({ queryKey })
  }

  const patchMembers = (change: (members: ProjectMember[]) => ProjectMember[]) => queryClient.setQueryData(membersQuery(project.id).queryKey, (old) => old && change(old))

  const { mutate: setRole } = useMutation({
    // One after the other, so that the last choice is the one that stays.
    scope: { id: `member-roles-${project.id}` },
    mutationFn: ({ member, role }: { member: ProjectMember; role: string }) => changeMemberRole(project.id, member.id, role),
    onMutate: ({ member, role }) => patchMembers((old) => old.map((other) => (other.id === member.id ? { ...other, role } : other))),
    onSuccess: (_, { member, role }) => toast.success(member.user_id === user?.id ? `You are now ${roleName(role)} here` : `${memberName(member)} is now ${roleName(role)}`, { id: `role-${member.id}` }),
    onError: (err) => toast.error(getApiErrorMessage(err, 'The role could not be changed')),
    // Also after a failure, to show again what is true
    onSettled: reload,
  })

  const changeRole = (member: ProjectMember, role: string) => {
    if (role === member.role) return
    if (member.user_id === user?.id) setOwnRole({ member, role })
    else setRole({ member, role })
  }

  const remove = async (member: ProjectMember) => {
    try {
      await membersApi.remove(project.id, member.id)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The member could not be removed'))
      return
    }
    const isSelf = member.user_id === user?.id
    toast.success(isSelf ? 'You left the project' : `${memberName(member)} was removed from the project`)
    if (isSelf && !isAdmin) {
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      return navigate({ to: '/dashboard/projects' })
    }
    const next = neighbourOf(member.id)
    if (item === member.id) onChoose(undefined, true)
    patchMembers((old) => old.filter(({ id }) => id !== member.id))
    reload()
    // Once the question has closed, which gives the focus back to a button that is gone
    setTimeout(() => (document.activeElement === document.body || !document.activeElement) && focusRow(next, addButton.current), 200)
  }

  const removalText = ({ member }: Pending) => {
    if (member.user_id === user?.id) return ownChangeText(isAdmin, 'removal')
    const jobs = overview?.get(member.user_id)?.open_job_count
    return `This person can no longer open the project. Their annotations stay.${jobs ? ` ${jobs === 1 ? 'One open job stays' : `${plural(jobs, 'open job')} stay`} in their name until you give ${jobs === 1 ? 'it' : 'them'} to somebody else.` : ''}`
  }

  return (
    <>
      {canManage && (
        <HeaderAction>
          <Button ref={addButton} size="sm" onClick={() => (isAdding ? document.getElementById('member-person')?.focus() : onChoose(NEW))}>
            <UserPlus />
            Add member
          </Button>
        </HeaderAction>
      )}
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        {!members && error ? (
          <ErrorState title="Could not load the members" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : members?.length === 0 ? (
          <EmptyState icon={Users} title="No members yet" action={canManage && !isAdding && <Button onClick={() => onChoose(NEW)}>Add the first member</Button>}>
            {canManage ? 'Add people so that you can give them jobs.' : 'Nobody was added to this project yet.'}
          </EmptyState>
        ) : (
          <>
            <ListBar>
              <SearchField label="Find a person" value={text} onChange={setText} />
              <span className="sr-only" aria-live="polite">
                {appliedText && members && `${shown.length.toLocaleString()} of ${plural(members.length, 'person', 'people')}`}
              </span>
            </ListBar>
            <ListHead
              className={COLUMNS[layout]}
              columns={
                <>
                  <span>Person</span>
                  <span>Role</span>
                  {layout === 'full' && <span>Open jobs</span>}
                  <span />
                </>
              }
            />
            {!members ? (
              <RowsSkeleton label="Loading the members" rows={Math.min(Math.max(project.member_count, 1), 12)} className="h-[66px]" />
            ) : shown.length === 0 ? (
              <EmptyState icon={Search} title="Nobody matches" action={<Button variant="outline" onClick={() => setText('')}>Show all members</Button>} />
            ) : (
              <ul aria-label="Members">
                {shown.map((member) => {
                  const name = memberName(member)
                  const isChosen = member.id === chosen?.id
                  const mayChange = canManage && !isOwner(member)
                  return (
                    <li
                      key={member.id}
                      onClick={(event) => onRowClicked(event, () => onChoose(member.id))}
                      className={cn(
                        rowClass(isChosen),
                        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-y-2 [contain-intrinsic-size:auto_66px] @max-[520px]:py-3 @min-[520px]:h-[66px]',
                        COLUMNS[layout]
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-3 pr-4">
                        <Avatar name={name} className="size-9 text-xs" />
                        <span className="min-w-0">
                          <RowName id={member.id} isChosen={isChosen} title={name} className="w-full type-name text-gray-900">
                            <span className="truncate">
                              {name}
                              {member.user_id === user?.id && <span className="font-normal text-gray-600"> (you)</span>}
                            </span>
                          </RowName>
                          {member.user?.email && (
                            <span title={member.user.email} className="block truncate text-xs text-gray-600">
                              {member.user.email}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="flex min-w-0 pr-2 @max-[520px]:order-3 @max-[520px]:pl-12">
                        {mayChange ? (
                          <Choice label={`Role of ${name}`} value={member.role} onChange={(role) => changeRole(member, role)} className="w-32">
                            {ROLES.map(({ id, label }) => (
                              <option key={id} value={id}>
                                {label}
                              </option>
                            ))}
                          </Choice>
                        ) : (
                          <span className={cn('text-sm text-gray-900', canManage && 'pl-[13px] @max-[520px]:pl-0')}>{roleName(isOwner(member) ? 'owner' : member.role)}</span>
                        )}
                      </span>
                      {layout === 'full' && (
                        <span className="min-w-0 @max-[520px]:order-4 @max-[520px]:col-span-2 @max-[520px]:pl-12">
                          <OpenJobs overview={overview?.get(member.user_id)} isCounting={overviewQuery.isFetching} />
                        </span>
                      )}
                      <span className="flex justify-end @max-[520px]:order-2">
                        <RowMenu
                          label={`More for ${name}`}
                          items={mayChange ? [{ name: member.user_id === user?.id ? 'Leave the project' : 'Remove from project', icon: <Trash2 />, onClick: () => setToRemove({ member }), isDanger: true }] : []}
                        />
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </ListFrame>

      {isAdding && <AddMemberPanel projectId={project.id} onAdded={reload} onClose={close} />}
      {chosen && (
        <MemberPanel
          key={chosen.id}
          member={chosen}
          isSelf={chosen.user_id === user?.id}
          isOwner={isOwner(chosen)}
          canManage={canManage}
          overview={overview?.get(chosen.user_id)}
          isCounting={isCounting}
          onRoleChange={(role) => changeRole(chosen, role)}
          onRemove={() => setToRemove({ member: chosen })}
          onClose={close}
        />
      )}
      <ConfirmationModal
        isOpen={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={() => (toRemove ? remove(toRemove.member) : undefined)}
        title={toRemove?.member.user_id === user?.id ? 'Leave this project?' : `Remove ${toRemove ? memberName(toRemove.member) : ''}?`}
        message={toRemove && removalText(toRemove)}
        confirmText={toRemove?.member.user_id === user?.id ? 'Leave' : 'Remove'}
        isDangerous
      />
      <ConfirmationModal
        isOpen={ownRole !== null}
        onClose={() => setOwnRole(null)}
        onConfirm={() => {
          if (ownRole?.role) setRole({ member: ownRole.member, role: ownRole.role })
        }}
        title={`Change your own role to ${roleName(ownRole?.role ?? '')}?`}
        message={ownChangeText(isAdmin, 'role')}
        confirmText="Change my role"
      />
    </>
  )
}

function OpenJobs({ overview, isCounting }: { overview: MemberOverview | undefined; isCounting: boolean }) {
  if (!overview) return isCounting && <span className="skeleton block h-8 w-full" />
  if (overview.open_job_count === 0) return <span className="block text-xs text-gray-600">No open jobs</span>
  const { open_job_count, annotated_images, total_images } = overview
  return (
    <span title={openJobsText(overview)} className="block">
      <span className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="truncate text-xs text-gray-600">{plural(open_job_count, 'job')}</span>
        <span className="type-figure shrink-0 text-gray-900">
          {annotated_images.toLocaleString()} <span className="text-gray-600">/ {total_images.toLocaleString()}</span>
          <span className="sr-only"> images done</span>
        </span>
      </span>
      <ProgressBar done={annotated_images} total={total_images} />
    </span>
  )
}
