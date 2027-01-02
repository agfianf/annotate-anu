import { useQuery } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { Avatar } from '@/components/ui/Avatar'
import { Choice } from '@/components/ui/Choice'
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
            <p id={`${formId}-error`} role="alert" className="min-w-0 flex-1 text-sm text-red-700">
              {message}{' '}
              {!error && (
                <button type="button" className="font-medium underline" onClick={() => void refetch()} disabled={isFetching}>
                  Try again
                </button>
              )}
            </p>
          )}
          <Button variant="ghost" className="-ml-4" onClick={onClose} disabled={isSaving}>
            Done
          </Button>
          {!isEverybodyIn && (
            <Button type="submit" form={formId} className="ml-auto" isLoading={isSaving}>
              Add member
            </Button>
          )}
        </>
      }
    >
      {isEverybodyIn ? (
        <p className="px-6 py-4 text-sm text-gray-900">Everybody with an account is a member already.</p>
      ) : (
        <form id={formId} onSubmit={add} noValidate>
          <div className="border-b border-rule px-6 pb-5 pt-4">
            <Choice
              isField
              autoFocus
              id="member-person"
              label="Person"
              search="Find a person"
              placeholder={users || loadError ? 'Choose a person' : 'Loading'}
              empty={users ? 'Nobody to add' : loadError ? 'Could not load the people' : 'Loading'}
              value={chosen}
              aria-invalid={!!error || undefined}
              aria-describedby={message ? `${formId}-error` : undefined}
              onChange={(person) => {
                setChosen(person)
                setError(null)
              }}
              options={(users ?? []).map((user) => ({ value: user.id, name: user.full_name || user.username, note: user.email, mark: <Avatar name={user.full_name || user.username} /> }))}
            />
          </div>
          <RoleChoice legend="What this person may do here" value={role} onChange={setRole} />
        </form>
      )}
    </ConfigPanel>
  )
}
