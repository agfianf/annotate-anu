import { useQuery } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { membersApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { roleName } from './config-logic'
import { ConfigPanel } from './ConfigPanel'
import { RoleChoice } from './RoleChoice'

/** Gives somebody with an account a role in the project. Several can be added in a row. */
export function AddMemberPanel({ projectId, onAdded, onClose }: { projectId: number; onAdded: () => void; onClose: () => void }) {
  const formId = useId()
  const { data: users, error: loadError, isFetching, refetch } = useQuery({
    queryKey: ['available-users', projectId],
    queryFn: () => membersApi.listAvailable(projectId),
    staleTime: 10_000,
  })
  const [chosen, setChosen] = useState('')
  const [role, setRole] = useState('annotator')
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const isEverybodyIn = users?.length === 0
  const message = error ?? (loadError && !users ? `The people could not be loaded. ${describeError(loadError)}` : null)

  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!chosen) return setError('Choose a person.')
    const person = users?.find(({ id }) => id === chosen)
    setIsSaving(true)
    setError(null)
    try {
      await membersApi.add(projectId, { user_id: chosen, role })
      toast.success(`${person?.full_name || person?.username || 'The person'} was added as ${roleName(role)}`)
      setChosen('')
      onAdded()
      requestAnimationFrame(() => document.getElementById('member-person')?.focus())
    } catch (err) {
      setError(describeError(err))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <ConfigPanel
      label="Add a member"
      title="Add a member"
      onClose={onClose}
      footer={
        <>
          {message && (
            <p id={`${formId}-error`} role="alert" className="min-w-0 flex-1 pl-1.5 text-[13px] text-red-700">
              {message}{' '}
              {!error && (
                <button type="button" className="font-medium underline" onClick={() => void refetch()} disabled={isFetching}>
                  Try again
                </button>
              )}
            </p>
          )}
          <Button variant="ghost" className="h-9 px-2.5" onClick={onClose} disabled={isSaving}>
            Done
          </Button>
          {!isEverybodyIn && (
            <Button type="submit" form={formId} className="ml-auto h-9 px-[13px]" isLoading={isSaving}>
              Add member
            </Button>
          )}
        </>
      }
    >
      {isEverybodyIn ? (
        <p className="px-[18px] py-4 text-sm text-gray-700">Everybody with an account is a member already.</p>
      ) : (
        <form id={formId} onSubmit={add} noValidate>
          <label className="grid gap-1.5 px-[18px] pt-3.5 text-[13px] font-medium leading-[18px] text-gray-700">
            Person
            <select
              id="member-person"
              className="field h-[38px] !py-0 text-sm font-normal"
              value={chosen}
              aria-invalid={!!error || undefined}
              aria-describedby={message ? `${formId}-error` : undefined}
              onChange={(event) => {
                setChosen(event.target.value)
                setError(null)
              }}
              autoFocus
            >
              <option value="">{users || loadError ? 'Choose a person' : 'Loading'}</option>
              {users?.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.full_name || user.username}, {user.email}
                </option>
              ))}
            </select>
          </label>
          <RoleChoice legend="What this person may do here" value={role} onChange={setRole} />
        </form>
      )}
    </ConfigPanel>
  )
}
