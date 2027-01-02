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
import { COORDINATE_FORMATS, coordinatesAfter } from '@/lib/vision-models'
import type { CoordinateFormat, RegisteredModel } from '@/types/byom'
import { EXAMPLE_ADDRESS } from './contract'
import { KindPicker } from './KindPicker'
import { isStandard, kindOfInfo, nameOfKind, setupOf, type KindId, type ModelInfo, type StandardKind } from './kinds'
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

interface RegisterModelDialogProps {
  isOpen: boolean
  onClose: () => void
  onRegistered: (model: RegisteredModel) => void
}

export function RegisterModelDialog({ isOpen, onClose, onRegistered }: RegisterModelDialogProps) {
  const id = useId()
  const [kind, setKind] = useState<KindId>('detector')
  const [form, setForm] = useState(EMPTY)
  const [part, setPart] = useState<GuidePart>('contract')
  const [way, setWay] = useState<Way>('build')
  const set = (change: Partial<typeof EMPTY>) => setForm((before) => ({ ...before, ...change }))

  const address = form.address.trim()
  const token = form.token.trim()
  const isVisionLlm = kind === 'visionLlm'
  const command = readCurl(form.curl)
  const isOtherApi = !!command && addressIn(command.url, pathsOf(kind)) === null
  const server = { endpoint_url: address, auth_token: token || undefined, ...setupOf(kind, form) }
  /** What an answer depends on. One for other settings is not shown any more. */
  const asked = JSON.stringify([kind, server, isStandard(kind) ? '' : form.prompt])

  const reset = () => {
    setForm(EMPTY)
    setKind('detector')
    setPart('contract')
    setWay('build')
    trying.reset()
    registering.reset()
  }

  /** What the server says about itself, if its kind is one that does. */
  const look = async (): Promise<ModelInfo | null> => {
    if (!isStandard(kind)) return null
    const info = await byomClient.look(address, server.auth_token)
    if (kindOfInfo(info) !== kind) throw new OtherKindError(info)
    return info
  }

  const trying = useMutation({
    mutationFn: async ({ file }: { file: File; asked: string }) => {
      const [size, info] = [await sizeOf(file), await look()]
      const result = await byomClient.tryModel({ name: form.name.trim() || info?.name || 'The model', ...server }, file, form.prompt)
      if (result.problem) throw new Error(result.problem)
      return { result, size, info, photo: URL.createObjectURL(file) }
    },
    onSuccess: ({ info }) => {
      if (info) setForm((before) => (before.name.trim() ? before : { ...before, name: info.name.slice(0, 100) }))
    },
  })
  const photo = trying.data?.photo
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo) }, [photo])

  const registering = useMutation<RegisteredModel, Error, { asked: string }>({
    mutationFn: async () => {
      const info = await look()
      return byomClient.registerModel({ name: form.name.trim() || info!.name.slice(0, 100), description: form.description.trim() || undefined, ...server })
    },
    onSuccess: (registered) => {
      toast.success(`${registered.name} is registered`)
      reset()
      onRegistered(registered)
    },
  })

  const isBusy = trying.isPending || registering.isPending
  const tried = trying.variables?.asked === asked ? trying : null
  const refused = registering.variables?.asked === asked ? registering.error : null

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

  const needs = !address ? 'Enter the address first.' : isVisionLlm && !form.modelName.trim() ? 'Enter the model name first.' : !isStandard(kind) && !form.prompt.trim() ? 'Say what to look for first.' : null

  /** What was typed stays for the next time, but not a command that may show a key. */
  const close = () => {
    set({ curl: '' })
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="Register a model"
      description="A model that runs on a server of yours or of a provider."
      blocking={registering.isPending}
      maxWidth="5xl"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={registering.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} isLoading={registering.isPending} disabled={trying.isPending}>
            Register model
          </Button>
        </>
      }
    >
      <div className="-m-6 grid lg:grid-cols-2 lg:divide-x lg:divide-rule max-lg:divide-y max-lg:divide-rule">
        <form
          id={`${id}-form`}
          className="min-w-0 divide-y divide-rule"
          onSubmit={(event) => {
            event.preventDefault()
            if (!isBusy) registering.mutate({ asked })
          }}
        >
          <div className="px-6 py-5">
            <KindPicker value={kind} onChange={choose} />
          </div>

          <div className="space-y-5 px-6 py-5">
            <div>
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
            </div>

            <TextField
              label="Address"
              type="url"
              required
              value={form.address}
              onChange={(event) => set({ address: event.target.value })}
              placeholder={EXAMPLE_ADDRESS[kind]}
              hint={
                isLocal(address) ? 'For the server of this app, localhost is that server itself. Use the address of the machine the model runs on.'
                  : isVisionLlm ? 'From the documentation of the provider. Most end in /v1. For OpenRouter it is https://openrouter.ai/api/v1.'
                  : `Without ${isStandard(kind) ? '/predict or /info' : '/inference/text'} at the end. The server of this app must be able to reach it.`
              }
            />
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
            <PasswordField
              label="Access token"
              autoComplete="off"
              value={form.token}
              onChange={(event) => set({ token: event.target.value })}
              hint={isVisionLlm ? 'The API key of a hosted model. A server of your own may need none. It stays on the server of this app.' : 'Optional. Sent as a bearer token with each request.'}
            />
            <TextField
              label="Name"
              required={!isStandard(kind)}
              maxLength={100}
              value={form.name}
              onChange={(event) => set({ name: event.target.value })}
              placeholder="Traffic detector"
              hint={isStandard(kind) ? 'Optional. Without one it has the name that the server gives.' : undefined}
            />
            <TextField
              label="Description"
              maxLength={500}
              value={form.description}
              onChange={(event) => set({ description: event.target.value })}
              hint="Optional. People see it when they choose a model."
            />
          </div>

          <div className="space-y-4 px-6 py-5">
            <div>
              <h3 className="text-sm font-medium text-gray-800">Try it before you register it</h3>
              <p className="mt-0.5 text-sm text-gray-600">Choose a photo and see what the model makes of it.</p>
            </div>
            {!isStandard(kind) && (
              <TextField label="What to look for" maxLength={200} value={form.prompt} onChange={(event) => set({ prompt: event.target.value })} placeholder="car" />
            )}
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
            {needs && <p id={`${id}-needs`} className="text-xs text-gray-600">{needs}</p>}
            {tried?.error && problem(tried.error, 'The model could not be tried.')}
            {tried?.data && <TryResult photo={tried.data.photo} size={tried.data.size} result={tried.data.result} />}
          </div>

          {refused && <div className="px-6 py-4">{problem(refused, 'The model could not be registered.')}</div>}
        </form>

        <ServerGuide
          kind={kind} address={address} hasToken={!!token} modelName={form.modelName} otherApi={isOtherApi ? form.curl : ''}
          part={part} onPart={setPart} way={way} onWay={setWay}
        />
      </div>
    </Modal>
  )
}
