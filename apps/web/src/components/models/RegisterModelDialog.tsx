import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { PasswordField, TextField } from '@/components/ui/TextField'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import { COORDINATE_FORMATS, coordinatesAfter } from '@/lib/vision-models'
import type { CoordinateFormat, EndpointConfig, RegisteredModel } from '@/types/byom'
import { FoldedSection } from './FoldedSection'
import { ModelTypePicker } from './ModelTypePicker'
import { EMPTY_MODEL, PRESETS, type PresetId } from './presets'
import { TechnicalFields } from './TechnicalFields'

/** Kinds that api-core can also play itself, for trying the app without a model. */
const BUILT_IN: Partial<Record<PresetId, string>> = {
  mockClassifier: 'internal://mock-classifier',
  mockDetector: 'internal://mock-detector',
  mockSegmenter: 'internal://mock-segmenter',
}

/** An address to go by for kinds whose address has a form of its own. */
const EXAMPLE_ADDRESS: Partial<Record<PresetId, string>> = {
  moondream: 'https://api.moondream.ai/v1',
  visionLlm: 'https://api.openai.com/v1',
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
  const isVisionLlm = type === 'visionLlm'
  const setEndpoint = (change: Partial<EndpointConfig>) =>
    setModel((previous) => ({ ...previous, endpoint_config: { ...previous.endpoint_config!, ...change } }))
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
          <Button variant="ghost" onClick={onClose} disabled={isPending}>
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
        className="-m-6 divide-y divide-rule"
        onSubmit={(event) => {
          event.preventDefault()
          mutate()
        }}
      >
        <div className="px-6 py-5">
          <ModelTypePicker value={type} onChange={chooseType} />
        </div>

        <div className="space-y-5 px-6 py-5">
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
                className="mt-0.5 h-4 w-4 accent-brand-600"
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
                placeholder={(type && EXAMPLE_ADDRESS[type]) ?? 'https://models.example.com'}
                hint={
                  type === 'moondream' ? (
                    <>
                      The cloud service, or a server of your own. The server of this app must be able to reach it. A key for the cloud comes from{' '}
                      <a href="https://console.moondream.ai" target="_blank" rel="noopener noreferrer" className="font-medium text-brand-800 underline">
                        console.moondream.ai
                      </a>
                      .
                    </>
                  ) : isVisionLlm ? (
                    'The base URL for the OpenAI format, from the documentation of the provider. Most end in /v1. For OpenRouter it is https://openrouter.ai/api/v1. The server of this app must be able to reach it.'
                  ) : (
                    'Without the path of the endpoint. The server of this app must be able to reach it.'
                  )
                }
              />
              {isVisionLlm && (
                <>
                  <TextField
                    label="Model name"
                    required
                    maxLength={200}
                    value={model.endpoint_config?.model_name ?? ''}
                    onChange={({ target: { value } }) =>
                      setEndpoint({
                        model_name: value,
                        coordinate_format: coordinatesAfter(model.endpoint_config?.model_name ?? '', value, model.endpoint_config?.coordinate_format),
                      })
                    }
                    placeholder="qwen3-vl:8b"
                    hint="As the provider calls it, for OpenRouter with the maker in front: google/gemini-4-carbon. It must be able to take images."
                  />
                  <div>
                    <label htmlFor="coordinate-format" className="mb-1.5 block text-sm font-medium text-gray-800">
                      How it gives positions
                    </label>
                    <select
                      id="coordinate-format"
                      value={model.endpoint_config?.coordinate_format}
                      onChange={(event) => setEndpoint({ coordinate_format: event.target.value as CoordinateFormat })}
                      aria-describedby="coordinate-format-note"
                      className="field"
                    >
                      {COORDINATE_FORMATS.map(({ value, name }) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <p id="coordinate-format-note" className="mt-1.5 text-sm text-gray-600">
                      Filled in from the model name where it is known. With the wrong one, boxes end up in the wrong place, so try the model on one image first.
                    </p>
                  </div>
                </>
              )}
              <PasswordField
                label="Access token"
                autoComplete="off"
                value={model.auth_token ?? ''}
                onChange={(event) => setModel({ ...model, auth_token: event.target.value })}
                hint={isVisionLlm ? 'The API key of a hosted model. A server of your own may need none. It stays on the server of this app.' : 'Optional. Sent as a bearer token with each request.'}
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
        </div>

        <FoldedSection
          title="Technical settings"
          hint={type && type !== 'custom' ? 'Filled in for this kind of model' : 'What it can do, how to read its answers'}
          open={isTechnicalOpen}
          onToggle={(event) => setIsTechnicalOpen(event.currentTarget.open)}
        >
          <TechnicalFields model={model} onChange={setModel} isVisionLanguageModel={type === 'moondream'} isVisionLlm={isVisionLlm} />
        </FoldedSection>

        {error && (
          <p role="alert" className="px-6 py-4 text-sm text-red-700">
            {getApiErrorMessage(error, error instanceof Error ? error.message : 'The model could not be registered.')}
          </p>
        )}
      </form>
    </Modal>
  )
}
