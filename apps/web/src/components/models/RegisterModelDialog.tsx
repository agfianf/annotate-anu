import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import toast from 'react-hot-toast'
import { Choice } from '@/components/ui/Choice'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Modal } from '@/components/ui/Modal'
import { PasswordField, TextField } from '@/components/ui/TextField'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import { addressIn, isCurl, readCurl } from '@/lib/curl'
import { cn } from '@/lib/utils'
import { COORDINATE_FORMATS, coordinatesAfter, detectProvider } from '@/lib/vision-models'
import type { CoordinateFormat, ModelUpdateRequest, RegisteredModel } from '@/types/byom'
import { EXAMPLE_ADDRESS } from './contract'
import { KindPicker } from './KindPicker'
import { isStandard, kindOfInfo, kindOfRegistered, nameOfKind, setupOf, type KindId, type ModelInfo, type StandardKind } from './kinds'
import { addressOf, isManaged } from './model-words'
import type { Way } from './prompts'
import { ServerGuide, type GuidePart } from './ServerGuide'
import { TryResult } from './TryResult'

const EMPTY = { curl: '', address: '', token: '', name: '', description: '', modelName: '', coordinates: 'xyxy_1000' as CoordinateFormat, prompt: '' }

/** What the app adds to the address of a model. */
const PATHS: Record<'standard' | 'sam3' | 'visionLlm', string[]> = {
  standard: ['/predict', '/info'],
  sam3: ['/inference/text', '/inference/bbox', '/health'],
  visionLlm: ['/chat/completions', '/models'],
}
const pathsOf = (kind: KindId) => PATHS[isStandard(kind) ? 'standard' : kind]

/** Asked by the server of the app, where localhost is something else than for the person who types it. */
const isLocal = (address: string) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(address.trim())

class OtherKindError extends Error {
  readonly kind: StandardKind
  constructor(info: ModelInfo) {
    const kind = kindOfInfo(info)
    super(`At /info this server says it is another kind: ${nameOfKind(kind)}. It has "kind": "${info.kind}"${info.kind === 'objects' ? ` and "outlines": ${info.outlines ?? false}` : ''}.`)
    this.kind = kind
  }
}

const sizeOf = async (file: File) => {
  // The browser turns it as it does in an <img>
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('This file is no photo that the browser can open') })
  const { width, height } = picture
  picture.close()
  return { width, height }
}

const plain = (address: string) => address.trim().replace(/\/+$/, '')

const formOf = ({ endpoint_url, name, description, endpoint_config }: RegisteredModel): typeof EMPTY => ({
  ...EMPTY,
  address: endpoint_url,
  name,
  description: description ?? '',
  modelName: endpoint_config?.model_name ?? '',
  coordinates: endpoint_config?.coordinate_format ?? EMPTY.coordinates,
})

interface RegisterModelDialogProps {
  isOpen: boolean
  onClose: () => void
  /** The one to change. It is read once, so give the dialog a key. */
  model?: RegisteredModel
  /** `isOtherServer` when something was changed that decides whether the model answers. */
  onSaved: (model: RegisteredModel, isOtherServer: boolean) => void
}

/** Registers a model, or changes one. */
export function RegisterModelDialog({ isOpen, onClose, model, onSaved }: RegisterModelDialogProps) {
  const id = useId()
  const before = model ? kindOfRegistered(model) : 'detector'
  const hasServer = !model || !isManaged(model)
  const [kind, setKind] = useState<KindId | null>(before)
  const [form, setForm] = useState(model ? () => formOf(model) : EMPTY)
  const [part, setPart] = useState<GuidePart>('contract')
  const [way, setWay] = useState<Way>('build')
  const set = (change: Partial<typeof EMPTY>) => setForm((before) => ({ ...before, ...change }))

  const address = form.address.trim()
  const token = form.token.trim()
  const isVisionLlm = kind === 'visionLlm'
  const command = readCurl(form.curl)
  const isOtherApi = !!command && !!kind && addressIn(command.url, pathsOf(kind)) === null
  const isMoved = !!model && plain(address) !== plain(model.endpoint_url)
  const isOtherKind = kind !== before
  const stored = model && formOf(model)
  const isOtherLlm = isVisionLlm && !!stored && (form.modelName.trim() !== stored.modelName || form.coordinates !== stored.coordinates)
  const isOtherServer = !model || isMoved || !!token || isOtherKind || isOtherLlm
  /** What a registered model has beyond the form, such as paths of its own, stays as long as its kind does. */
  const setup = !model || (kind && isOtherKind)
    ? setupOf(kind!, form)
    : { capabilities: model.capabilities ?? undefined, endpoint_config: { ...model.endpoint_config, ...(isVisionLlm && setupOf(kind, form).endpoint_config) } }
  const server = { endpoint_url: address, auth_token: token || undefined, ...setup }
  const hasToken = !!token || (!!model?.has_token && !isMoved)
  /** Whether it has to be told what to find. */
  const asksByName = kind ? !isStandard(kind) : !!model?.capabilities && !model.capabilities.supports_auto_detect && !model.capabilities.supports_classification
  const canTry = hasServer && (!!kind || detectProvider(model!) !== 'moondream')
  /** What an answer depends on. One for other settings is not shown any more. */
  const asked = JSON.stringify([kind, server, asksByName ? form.prompt : ''])

  const reset = () => {
    setForm(EMPTY)
    setKind('detector')
    setPart('contract')
    setWay('build')
    trying.reset()
    saving.reset()
  }

  /** What the server says about itself, if its kind is one that does. */
  const look = async (): Promise<ModelInfo | null> => {
    if (!kind || !isStandard(kind)) return null
    const info = await byomClient.look(address, server.auth_token, model?.id)
    if (kindOfInfo(info) !== kind) throw new OtherKindError(info)
    return info
  }

  const trying = useMutation({
    mutationFn: async ({ file }: { file: File; asked: string }) => {
      const [size, info] = [await sizeOf(file), await look()]
      const result = await byomClient.tryModel({ name: form.name.trim() || info?.name || 'The model', model_id: model?.id, ...server }, file, form.prompt)
      if (result.problem) throw new Error(result.problem)
      return { result, size, info, photo: URL.createObjectURL(file) }
    },
    onSuccess: ({ info }) => {
      if (info) setForm((before) => (before.name.trim() ? before : { ...before, name: info.name.slice(0, 100) }))
    },
  })
  const photo = trying.data?.photo
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo) }, [photo])

  /** Only what is different, so that a name can be changed while the server is down. */
  const change = (model: RegisteredModel) => {
    const [name, description] = [form.name.trim(), form.description.trim()]
    const changes: ModelUpdateRequest = {
      ...(name !== model.name && { name }),
      ...(description !== (model.description ?? '') && { description }),
      ...(isMoved && { endpoint_url: address }),
      ...(token && { auth_token: token }),
      ...(isOtherKind ? setup : isOtherLlm && { endpoint_config: setup.endpoint_config }),
    }
    return Object.keys(changes).length > 0 ? byomClient.updateModel(model.id, changes) : model
  }

  const saving = useMutation<RegisteredModel, Error, { asked: string }>({
    mutationFn: async () => {
      const info = isOtherServer ? await look() : null
      if (model) return change(model)
      return byomClient.registerModel({ name: form.name.trim() || info!.name.slice(0, 100), description: form.description.trim() || undefined, ...server })
    },
    onSuccess: (saved) => {
      toast.success(model ? `${saved.name} is saved` : `${saved.name} is registered`)
      if (!model) reset()
      onSaved(saved, isOtherServer)
    },
  })

  const canNameItself = !model && !!kind && isStandard(kind)
  const isBusy = trying.isPending || saving.isPending
  const tried = trying.variables?.asked === asked ? trying : null
  /** Stays when something is corrected, such as a missing token, so that it need not be chosen again. */
  const lastPhoto = trying.variables?.file
  const refused = saving.variables?.asked === asked ? saving.error : null

  const choose = (next: KindId) => {
    setKind(next)
    if (command) readInto(next, form.curl)
  }

  /** Fills in what the command says, or keeps it for the prompt when it is for an API of another form. */
  const readInto = (kind: KindId, curl: string) => {
    const read = readCurl(curl)
    if (!read) return
    const found = addressIn(read.url, pathsOf(kind))
    if (found === null) {
      setPart('prompt')
      setWay('convert')
      return
    }
    setPart('contract')
    set({
      address: found,
      ...(read.token && { token: read.token }),
      ...(read.modelName && kind === 'visionLlm' && { modelName: read.modelName, coordinates: coordinatesAfter(form.modelName, read.modelName, form.coordinates) }),
    })
  }

  const problem = (error: Error, otherwise: string) => (
    <p role="alert" className="text-sm text-red-700 [overflow-wrap:anywhere]">
      {getApiErrorMessage(error, error.message || otherwise)}
      {error instanceof OtherKindError && (
        <button type="button" onClick={() => choose(error.kind)} className="ml-1.5 font-medium underline">Choose {nameOfKind(error.kind)}</button>
      )}
    </p>
  )

  const needs = !address ? 'Enter the address first.' : isVisionLlm && !form.modelName.trim() ? 'Enter the model name first.' : asksByName && !form.prompt.trim() ? 'Say what to look for first.' : null

  /** What was typed stays for the next time, but not a command that may show a key. */
  const close = () => {
    set({ curl: '' })
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={model ? `Edit ${model.name}` : 'Register a model'}
      description={model ? (hasServer ? 'Projects that use it keep their settings.' : `${addressOf(model)}.`) : 'A model that runs on a server of yours or of a provider.'}
      blocking={saving.isPending}
      maxWidth={hasServer && kind ? '5xl' : '2xl'}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={saving.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} isLoading={saving.isPending} disabled={trying.isPending}>
            {model ? 'Save' : 'Register model'}
          </Button>
        </>
      }
    >
      <div className={cn('-m-6', hasServer && kind && 'grid lg:grid-cols-2 lg:divide-x lg:divide-rule max-lg:divide-y max-lg:divide-rule')}>
        <form
          id={`${id}-form`}
          className="min-w-0 divide-y divide-rule"
          onSubmit={(event) => {
            event.preventDefault()
            if (!isBusy) saving.mutate({ asked })
          }}
        >
          {hasServer && (
            <div className="space-y-3 px-6 py-5">
              <KindPicker value={kind} onChange={choose} />
              {!kind && <p className="text-sm text-gray-600">This model was registered with settings of its own and keeps them. Choose a kind only if its server now answers that way.</p>}
            </div>
          )}

          <div className="space-y-5 px-6 py-5">
            {hasServer && kind && <div>
              <label htmlFor={`${id}-curl`} className="mb-1.5 block text-sm font-medium text-gray-800">Curl command</label>
              <textarea
                id={`${id}-curl`}
                rows={2}
                spellCheck={false}
                autoComplete="off"
                value={form.curl}
                onChange={({ target: { value } }) => {
                  set({ curl: value })
                  readInto(kind, value)
                }}
                placeholder={`curl ${EXAMPLE_ADDRESS[kind]}${pathsOf(kind)[0]}`}
                aria-describedby={`${id}-curl-note`}
                className="field font-mono text-xs"
              />
              <p id={`${id}-curl-note`} role="status" className={cn('mt-1.5 text-sm', form.curl.trim() && (isOtherApi || !command) ? 'text-amber-800' : 'text-gray-600')}>
                {!form.curl.trim() ? 'Optional. Paste one that works, and the fields below are filled in from it.'
                  : !command ? (isCurl(form.curl) ? 'There is no address in this command yet.' : 'This is no curl command.')
                  : isOtherApi ? 'This API is not asked the way this app does it, so it needs a small server in between. The prompt for it is ready, with this command in it.'
                  : 'The fields below are filled in from it.'}
              </p>
            </div>}

            {hasServer && <TextField
              label="Address"
              type="url"
              required
              value={form.address}
              onChange={(event) => set({ address: event.target.value })}
              placeholder={kind ? EXAMPLE_ADDRESS[kind] : undefined}
              hint={
                isLocal(address) ? 'For the server of this app, localhost is that server itself. Use the address of the machine the model runs on.'
                  : isVisionLlm ? 'From the documentation of the provider. Most end in /v1. For OpenRouter it is https://openrouter.ai/api/v1.'
                  : `${kind ? `Without ${isStandard(kind) ? '/predict or /info' : '/inference/text'} at the end. ` : ''}The server of this app must be able to reach it.`
              }
            />}
            {isVisionLlm && (
              <>
                <TextField
                  label="Model name"
                  required
                  maxLength={200}
                  value={form.modelName}
                  onChange={({ target: { value } }) => set({ modelName: value, coordinates: coordinatesAfter(form.modelName, value, form.coordinates) })}
                  placeholder="qwen3-vl:8b"
                  hint="As the provider calls it, for OpenRouter with the maker in front: google/gemini-4-carbon. It must be able to take images."
                />
                <div>
                  <Choice
                    isField
                    id="coordinate-format"
                    label="How it gives positions"
                    value={form.coordinates}
                    onChange={(format) => set({ coordinates: format as CoordinateFormat })}
                    aria-describedby="coordinate-format-note"
                    options={COORDINATE_FORMATS}
                  />
                  <p id="coordinate-format-note" className="mt-1.5 text-sm text-gray-600">
                    Filled in from the model name where it is known. With the wrong one, boxes end up in the wrong place, so try it on a photo.
                  </p>
                </div>
              </>
            )}
            {hasServer && <PasswordField
              label="Access token"
              autoComplete="off"
              value={form.token}
              onChange={(event) => set({ token: event.target.value })}
              hint={model?.has_token ? (isMoved ? 'The stored one was for the old address and is removed. Enter it again if the new address needs it.' : 'One is stored. Leave this empty to keep it.') : isVisionLlm ? 'The API key of a hosted model. A server of your own may need none. It stays on the server of this app.' : 'Optional. Sent as a bearer token with each request.'}
            />}
            <TextField
              label="Name"
              required={!canNameItself}
              maxLength={100}
              value={form.name}
              onChange={(event) => set({ name: event.target.value })}
              placeholder="Traffic detector"
              hint={canNameItself ? 'Optional. Without one it has the name that the server gives.' : undefined}
            />
            <TextField
              label="Description"
              maxLength={500}
              value={form.description}
              onChange={(event) => set({ description: event.target.value })}
              hint="Optional. People see it when they choose a model."
            />
          </div>

          {canTry && <div className="space-y-4 px-6 py-5">
            <div>
              <h3 className="text-sm font-medium text-gray-800">{model ? 'Try it before you save' : 'Try it before you register it'}</h3>
              <p className="mt-0.5 text-sm text-gray-600">Choose a photo and see what the model makes of it.</p>
            </div>
            {asksByName && (
              <TextField label="What to look for" maxLength={200} value={form.prompt} onChange={(event) => set({ prompt: event.target.value })} placeholder="car" />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <label
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'relative has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2',
                  needs || isBusy ? 'pointer-events-none opacity-60' : 'cursor-pointer'
                )}
              >
                <span aria-live="polite">{trying.isPending ? 'Asking the model' : 'Choose a photo'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={!!needs || isBusy}
                  aria-describedby={needs ? `${id}-needs` : undefined}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) trying.mutate({ file, asked })
                  }}
                />
              </label>
              {lastPhoto && !tried?.data && !needs && !isBusy && (
                <>
                  <Button type="button" variant="outline" size="sm" onClick={() => trying.mutate({ file: lastPhoto, asked })}>Try again</Button>
                  <span className="min-w-0 truncate text-xs text-gray-600">{lastPhoto.name}</span>
                </>
              )}
            </div>
            {needs && <p id={`${id}-needs`} className="text-xs text-gray-600">{needs}</p>}
            {tried?.error && problem(tried.error, 'The model could not be tried.')}
            {tried?.data && <TryResult photo={tried.data.photo} size={tried.data.size} result={tried.data.result} />}
          </div>}

          {refused && <div className="px-6 py-4">{problem(refused, model ? 'The model could not be saved.' : 'The model could not be registered.')}</div>}
        </form>

        {hasServer && kind && <ServerGuide
          kind={kind} address={address} hasToken={hasToken} modelName={form.modelName} otherApi={isOtherApi ? form.curl : ''}
          part={part} onPart={setPart} way={way} onWay={setWay}
        />}
      </div>
    </Modal>
  )
}
