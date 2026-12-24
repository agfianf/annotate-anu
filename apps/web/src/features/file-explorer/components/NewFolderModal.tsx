import { useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { TextField } from '@/components/ui/TextField'
import { getApiErrorMessage } from '@/lib/api-error'
import { shareApi } from '../api/share'
import { validateFolderPath } from '../utils/validation'

interface NewFolderModalProps {
  /** The folder that the new one goes into. */
  parent: string
  onClose: () => void
  onCreated: () => void
}

export function NewFolderModal({ parent, onClose, onCreated }: NewFolderModalProps) {
  const [name, setName] = useState('')
  const [failure, setFailure] = useState<string>()
  const [isCreating, setIsCreating] = useState(false)
  const validation = validateFolderPath(name)
  const error = failure ?? (name.trim() ? validation.error : undefined)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (!validation.valid) return setFailure(validation.error)
    setIsCreating(true)
    try {
      const { created } = await shareApi.createNestedDirectories(parent, name.trim())
      if (created.length === 0) return setFailure('A folder with this name is already here')
      toast.success('Folder created')
      onCreated()
      onClose()
    } catch (err) {
      setFailure(getApiErrorMessage(err, 'The folder could not be created'))
    } finally {
      setIsCreating(false)
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="New folder"
      description={`In ${parent || 'All files'}`}
      maxWidth="md"
      blocking={isCreating}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button type="submit" form="new-folder" isLoading={isCreating}>
            Create folder
          </Button>
        </>
      }
    >
      <form id="new-folder" onSubmit={create} noValidate>
        <TextField
          label="Name"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setFailure(undefined)
          }}
          error={error}
          hint="Write folder/subfolder to make both at once."
          autoComplete="off"
          disabled={isCreating}
        />
      </form>
    </Modal>
  )
}
