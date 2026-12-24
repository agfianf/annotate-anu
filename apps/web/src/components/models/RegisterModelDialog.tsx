import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { PasswordField, TextField } from '@/components/ui/TextField'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import type { RegisteredModel } from '@/types/byom'
import { ModelTypePicker } from './ModelTypePicker'
import { EMPTY_MODEL, PRESETS, type PresetId } from './presets'
import { TechnicalFields } from './TechnicalFields'

/** Kinds that api-core can also play itself, for trying the app without a model. */
const BUILT_IN: Partial<Record<PresetId, string>> = {
  mockClassifier: 'internal://mock-classifier',
  mockDetector: 'internal://mock-detector',
  mockSegmenter: 'internal://mock-segmenter',
}

interface RegisterModelDialogProps {
  isOpen: boolean
  onClose: () => void
  onRegistered: (model: RegisteredModel) => void
}

export function RegisterModelDialog({ isOpen, onClose, onRegistered }: RegisterModelDialogProps) {
  const [model, setModel] = useState(EMPTY_MODEL)
  const [type, setType] = useState<PresetId | null>(null)
  const [isTechnicalOpen, setIsTechnicalOpen] = useState(false)
  const builtInUrl = type ? BUILT_IN[type] : undefined
  const isBuiltIn = builtInUrl !== undefined && model.endpoint_url === builtInUrl

  const reset = () => {
    setModel(EMPTY_MODEL)
    setType(null)
    setIsTechnicalOpen(false)
  }

  const { mutate, isPending, error } = useMutation({
    mutationFn: () =>
      byomClient.registerModel({
        ...model,
        name: model.name.trim(),
        auth_token: model.auth_token || undefined,
        description: model.description || undefined,
      }),
    onSuccess: (registered) => {
      toast.success(`${registered.name} is registered`)
      reset()
      onRegistered(registered)
    },
  })

  const chooseType = (id: PresetId) => {
    const { capabilities, endpoint_config } = PRESETS[id]
    setModel((previous) => ({
      ...previous,
      // Leaving a built-in kind also leaves its address behind.
      endpoint_url: previous.endpoint_url.startsWith('internal://') ? '' : previous.endpoint_url,
      capabilities: { supports_classification: false, ...capabilities },
      endpoint_config,
    }))
    setType(id)
    if (id === 'custom') setIsTechnicalOpen(true)
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Register a model"
      description="A model that runs on a server of yours or of a provider."
      blocking={isPending}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" form="register-model" isLoading={isPending}>
            Register model
          </Button>
        </>
      }
    >
      <form
        id="register-model"
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault()
          mutate()
        }}
      >
        <ModelTypePicker value={type} onChange={chooseType} />

        <TextField
          label="Name"
          required
          maxLength={100}
          value={model.name}
          onChange={(event) => setModel({ ...model, name: event.target.value })}
          placeholder="Traffic detector"
        />

        {builtInUrl && (
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={isBuiltIn}
              onChange={(event) => setModel({ ...model, endpoint_url: event.target.checked ? builtInUrl : '' })}
              className="mt-0.5 h-4 w-4 accent-emerald-600"
            />
            <span className="text-sm">
              <span className="font-medium text-gray-900">Use made-up results instead of a server</span>
              <span className="block text-gray-600">For trying the app out. Add the classes it should return under the technical settings.</span>
            </span>
          </label>
        )}

        {!isBuiltIn && (
          <>
            <TextField
              label="Address"
              type="url"
              required
              value={model.endpoint_url}
              onChange={(event) => setModel({ ...model, endpoint_url: event.target.value })}
              placeholder={type === 'moondream' ? 'https://api.moondream.ai' : 'https://models.example.com'}
              hint={
                type === 'moondream' ? (
                  <>
                    The cloud service, or your own server if its address contains the word moondream. A key for the cloud comes from{' '}
                    <a href="https://console.moondream.ai" target="_blank" rel="noopener noreferrer" className="font-medium text-emerald-800 underline">
                      console.moondream.ai
                    </a>
                    .
                  </>
                ) : (
                  'Without the path of the endpoint. The server of this app must be able to reach it.'
                )
              }
            />
            <PasswordField
              label="Access token"
              autoComplete="off"
              value={model.auth_token ?? ''}
              onChange={(event) => setModel({ ...model, auth_token: event.target.value })}
              hint="Optional. Sent as a bearer token with each request."
            />
          </>
        )}

        <div>
          <label htmlFor="model-description" className="mb-1.5 block text-sm font-medium text-gray-800">
            Description
          </label>
          <textarea
            id="model-description"
            rows={2}
            maxLength={500}
            value={model.description ?? ''}
            onChange={(event) => setModel({ ...model, description: event.target.value })}
            placeholder="Optional. What it was trained on, for example."
            className="field"
          />
        </div>

        <details open={isTechnicalOpen} onToggle={(event) => setIsTechnicalOpen(event.currentTarget.open)} className="rounded-lg border border-gray-300">
          <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium text-gray-900 hover:bg-gray-50">
            Technical settings
            <span className="ml-2 font-normal text-gray-600">{type && type !== 'custom' ? 'Filled in for this kind of model' : 'What it can do, how to read its answers'}</span>
          </summary>
          <div className="border-t border-gray-200 p-4">
            <TechnicalFields model={model} onChange={setModel} isVisionLanguageModel={type === 'moondream'} />
          </div>
        </details>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {getApiErrorMessage(error, error instanceof Error ? error.message : 'The model could not be registered.')}
          </p>
        )}
      </form>
    </Modal>
  )
}
