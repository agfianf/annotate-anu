import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { PasswordField, TextField } from '@/components/ui/TextField'
import { getApiErrorMessage } from '@/lib/api-error'
import type { CvatSignIn } from '@/lib/cvat-import-client'

interface SignInFormProps {
  start?: Omit<CvatSignIn, 'password'>
  submitText: string
  /** The form stays, with the reason, when this fails. */
  onSubmit: (signIn: CvatSignIn) => Promise<unknown>
}

/** An account on the CVAT server. The password stays in this page and is never stored in the browser. */
export function SignInForm({ start, submitText, onSubmit }: SignInFormProps) {
  const [address, setAddress] = useState(start?.address ?? '')
  const [username, setUsername] = useState(start?.username ?? '')
  const [password, setPassword] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setIsBusy(true)
    setError(null)
    try {
      await onSubmit({ address: address.trim(), username: username.trim(), password })
    } catch (reason) {
      setError(getApiErrorMessage(reason, 'CVAT could not be reached'))
      setIsBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <TextField label="Address of CVAT" name="cvat-address" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="http://cvat.example.com:8080" inputMode="url" autoComplete="off" spellCheck={false} required autoFocus={!start} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Username" name="cvat-username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        <PasswordField label="Password" name="cvat-password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required autoFocus={!!start} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" isLoading={isBusy}>
          {submitText}
        </Button>
        {isBusy && (
          <p role="status" className="text-sm text-gray-600">
            A large server needs some seconds
          </p>
        )}
      </div>
    </form>
  )
}
