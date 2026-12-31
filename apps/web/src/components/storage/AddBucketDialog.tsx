import { useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { FoldedSection } from '@/components/models/FoldedSection'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { PasswordField, TextField } from '@/components/ui/TextField'
import { describeError } from '@/lib/api-error'
import { storageClient } from '@/lib/storage-client'

const EMPTY_FORM = {
  name: '',
  bucket: '',
  access_key: '',
  secret_key: '',
  endpoint_url: '',
  region: 'us-east-1',
  prefix: '',
  use_ssl: true,
}
type TextKey = Exclude<keyof typeof EMPTY_FORM, 'use_ssl'>

const REQUIRED: Partial<Record<TextKey, string>> = {
  bucket: 'Enter the name of the bucket.',
  access_key: 'Enter the access key.',
  secret_key: 'Enter the secret key.',
}

/** Connects a bucket. The server tests the credentials while saving them. */
export function AddBucketDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [form, setForm] = useState(EMPTY_FORM)
  const [errors, setErrors] = useState<Partial<Record<TextKey, string>>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const field = (name: TextKey) => ({
    id: `bucket-${name}`,
    value: form[name],
    error: errors[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value
      setForm((current) => ({
        ...current,
        [name]: value,
        // An address says itself whether it is encrypted.
        ...(name === 'endpoint_url' && /^https?:\/\//.test(value) ? { use_ssl: value.startsWith('https') } : {}),
      }))
      setErrors((current) => ({ ...current, [name]: undefined }))
    },
  })

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const missing = Object.fromEntries(
      Object.entries(REQUIRED).filter(([name]) => !form[name as TextKey].trim())
    ) as typeof REQUIRED
    setErrors(missing)
    setFailure(null)
    const first = Object.keys(missing)[0]
    if (first) {
      document.getElementById(`bucket-${first}`)?.focus()
      return
    }
    setIsSaving(true)
    try {
      const created = await storageClient.create({
        ...form,
        name: form.name.trim() || form.bucket.trim(),
        bucket: form.bucket.trim(),
        endpoint_url: form.endpoint_url.trim() || null,
        region: form.region.trim() || null,
      })
      if (created.healthy) toast.success(`Connected to ${created.bucket}`)
      else toast.error(`Saved, but the bucket does not answer: ${created.last_status}`)
      onAdded()
      onClose()
    } catch (error) {
      setFailure(describeError(error))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Connect a bucket"
      description="Works with Amazon S3, MinIO and other S3 servers. Keys are encrypted before they are stored."
      maxWidth="lg"
      blocking={isSaving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" form="add-bucket" isLoading={isSaving}>
            Connect
          </Button>
        </>
      }
    >
      <form id="add-bucket" onSubmit={save} className="-m-6 divide-y divide-rule" noValidate>
        <div className="space-y-4 px-6 py-5">
          <TextField label="Bucket" placeholder="my-bucket" autoFocus {...field('bucket')} />
          <TextField label="Server address" hint="Leave empty for Amazon S3." placeholder="http://minio:9000" {...field('endpoint_url')} />
        </div>
        <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
          <TextField label="Access key" autoComplete="off" {...field('access_key')} />
          <PasswordField label="Secret key" autoComplete="new-password" {...field('secret_key')} />
        </div>
        <FoldedSection title="More options">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Name in this app" placeholder={form.bucket || 'Same as the bucket'} {...field('name')} />
            <TextField label="Region" {...field('region')} />
            <TextField label="Only this folder" placeholder="datasets/2026" {...field('prefix')} />
            <label className="flex h-9 items-center gap-2 self-end text-sm text-gray-800">
              <input
                type="checkbox"
                checked={form.use_ssl}
                onChange={(event) => setForm({ ...form, use_ssl: event.target.checked })}
                className="h-4 w-4 accent-brand-600"
              />
              Encrypted connection (TLS)
            </label>
          </div>
        </FoldedSection>
        {failure && (
          <p role="alert" className="px-6 py-4 text-sm text-red-700">
            {failure}
          </p>
        )}
      </form>
    </Modal>
  )
}
