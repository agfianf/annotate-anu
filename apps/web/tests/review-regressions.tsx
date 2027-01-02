/** Checks of pages whose requests are slow or fail, with the clients replaced by answers given here. */

import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { Toaster } from 'react-hot-toast'
import { useAnnotateSet } from '../src/components/explore/gallery/useAnnotateSet'
import { SetsButton } from '../src/components/explore/toolbar/SetsButton'
import { NoModel } from '../src/components/explore/ai/AiDialogParts'
import { ModelFiles } from '../src/components/models/ModelFiles'
import { RegisterModelDialog } from '../src/components/models/RegisterModelDialog'
import { ReviewScreen } from '../src/components/qc/ReviewScreen'
import { ROITileGrid } from '../src/components/qc/ROITileGrid'
import { AuthContext } from '../src/contexts/AuthContext'
import { shareApi, uploadImages } from '../src/features/file-explorer'
import { projectsApi, setsApi, type SetInfo } from '../src/lib/api-client'
import { byomClient } from '../src/lib/byom-client'
import { modelEndpointUrl, modelServerClient } from '../src/lib/model-server-client'
import { qcClient, type QCItem, type QCStats, type ROITile } from '../src/lib/qc-client'
import ModelConfigPage from '../src/pages/ModelConfigPage'
import type { ModelRegistrationRequest, ModelUpdateRequest, RegisteredModel } from '../src/types/byom'
import { assert, until } from './regression-tools'

const auth = { user: { id: 'u', role: 'admin' }, isAuthenticated: true } as never
const stats: QCStats = { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 1 }
const settle = () => new Promise((resolve) => setTimeout(resolve, 60))

export function show(children: ReactNode, value = auth) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const rootRoute = createRootRoute({ component: () => <>{children}<Toaster /></> })
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) })
  root.render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={value}><RouterProvider router={router as never} /></AuthContext.Provider>
    </QueryClientProvider>
  )
  const button = (text: string) => [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(text))
  return { host, button, close: () => { root.unmount(); host.remove() } }
}

async function checkCrops(passed: string[]) {
  const tile = (label: string, index: number): ROITile => ({
    item_key: `${label}-${index}`, image_id: `${index}`, filename: `${label}-${index}.jpg`, label_id: label, label_name: label, label_color: null, confidence: null,
    crop_url: 'data:,',
  })
  const classes = ['cat', 'dog'].map((label) => ({ label_id: label, label_name: label, label_color: null, count: 2 }))
  const answer = (label: string) => ({ tiles: [tile(label, 0), tile(label, 1)], remaining: 2, classes })
  const waiting: Record<string, { resolve: (value: ReturnType<typeof answer>) => void; reject: (error: Error) => void }> = {}
  qcClient.getROITiles = (_session, label) =>
    label ? new Promise((resolve, reject) => { waiting[label] = { resolve, reject } }) : Promise.resolve(answer('cat'))
  const recorded: string[] = []
  qcClient.recordBulk = async (_session, items) => { recorded.push(...items.map(({ item_key }) => item_key)); return { recorded: items.length, stats } }

  const { host, button, close } = show(<ROITileGrid sessionId="s" mayOnlyLook={false} onJudged={() => {}} again={[]} onDone={() => {}} />)
  const crops = () => host.querySelectorAll('img').length
  /** Only there while crops are shown. */
  const confirm = () => button(' right') as HTMLButtonElement | undefined
  await until(() => !!waiting.cat)
  const { cat } = waiting
  delete waiting.cat
  cat.resolve(answer('cat'))
  await until(() => crops() === 2)
  // The links of these crops lead nowhere, so the list is read again for new ones, once a minute at most.
  await until(() => !!waiting.cat)
  assert(crops() === 2 && confirm()?.disabled, 'The crops stay while their links are renewed, and cannot be judged until then')
  button('dog')!.click()
  await until(() => !!waiting.dog)
  assert(crops() === 0 && !confirm(), 'No crop of the old class can be judged while another class loads')
  waiting.dog.reject(new Error('down'))
  await until(() => host.textContent!.includes('Could not load the crops'))
  assert(crops() === 0 && !confirm(), 'Nothing can be confirmed when the crops could not be loaded')

  delete waiting.cat
  button('cat')!.click()
  await until(() => !!waiting.cat)
  delete waiting.dog
  button('dog')!.click()
  await until(() => !!waiting.dog)
  waiting.dog.resolve({ ...answer('dog'), tiles: [tile('dog', 0)] })
  await until(() => crops() === 1)
  waiting.cat.resolve(answer('cat'))
  await settle()
  assert(crops() === 1 && host.querySelector('img')!.closest('button')!.title === 'dog-0.jpg', 'A late answer for another class is ignored')
  confirm()!.click()
  await until(() => recorded.length > 0)
  assert(recorded.join() === 'dog-0', 'Only the crop that is shown gets a verdict')
  close()
  passed.push('crops that are not shown, or are of another class, cannot be judged')
}

async function checkQueue(passed: string[]) {
  const item = (index: number): QCItem => ({
    item_key: `i${index}`, image_id: `${index}`, job_id: null, filename: `${index}.jpg`, s3_key: '', width: 4, height: 3, shapes: [], thumbnail_url: null, annotated_by: null,
  })
  const total = 5
  let open = Array.from({ length: total }, (_, index) => item(index))
  const counts = (): QCStats => ({ ...stats, by_verdict: { good: total - open.length }, reviewed: total - open.length, settled: total - open.length })
  qcClient.getSession = async () => ({
    id: 's', project_id: 1, name: 'Review', mode: 'instance', job_id: null, created_by: 'u', created_at: '', stats: counts(), total_items: total, config: { replicas: 1, agreement_threshold: 1, max_votes: 1 },
  })
  let isDown = false
  const page = (items: QCItem[]) => ({ items: items.slice(0, 2), remaining: items.length, mode: 'instance' })
  qcClient.getQueue = async () => { if (isDown) throw new Error('down'); return page(open) }
  qcClient.recordVerdict = async (_session, { item_key }) => { open = open.filter((other) => other.item_key !== item_key); return { stats: counts() } }
  qcClient.undo = async (_session, key) => { open = [item(Number(key.slice(1))), ...open]; return { stats: counts() } }
  qcClient.listItems = async () => ({ items: [], total: 0, reasons: [] })
  projectsApi.list = async () => []
  // Verdicts are only sent for the person who is signed in, and the images are not what this is about.
  localStorage.setItem('user', JSON.stringify({ id: 'u' }))
  const originalFetch = window.fetch
  window.fetch = async () => new Response(null, { status: 404 })

  const { host, button, close } = show(<ReviewScreen sessionId="s" />)
  const says = (text: string) => host.textContent!.includes(text)
  const good = () => host.querySelector<HTMLButtonElement>('[aria-label="Your verdict"] [aria-keyshortcuts="D"]')
  /** The image on screen. */
  const shows = (index: number) => host.querySelector('[aria-label="This image"] h2')?.textContent === `${index}.jpg`
  const isFinished = () => !!host.querySelector('[aria-label="How it was judged"]')
  await until(() => shows(0) && says('0 of 5 judged'))
  isDown = true
  good()!.click()
  await until(() => shows(1) && says('1 of 5 judged'))
  await settle()
  good()!.click()
  await until(() => says('Could not load the images'))
  await settle()
  assert(says('Could not load the images') && !isFinished(), 'A review with images left is not called finished when they fail to load')

  isDown = false
  button('Try again')!.click()
  await until(() => shows(2) && says('2 of 5 judged'))

  // The last image comes back without asking the server for it
  isDown = true
  button('Undo')!.click()
  await until(() => shows(1) && says('1 of 5 judged'))
  await until(() => open.length === 4)
  isDown = false
  good()!.click()
  await until(() => shows(2) && says('2 of 5 judged'))

  // The next images arrive only after the last one on screen was judged
  let release: (() => void) | undefined
  qcClient.getQueue = () => new Promise((resolve) => { release = () => resolve(page(open)) })
  while (good()) {
    good()!.click()
    await settle()
  }
  await until(() => !!release)
  assert(open.length > 0 && !!host.querySelector('[aria-label="Loading the review"]') && !isFinished(), 'A review is not called finished while the next images load')
  qcClient.getQueue = async () => page(open)
  release!()
  await until(() => !!good())
  while (open.length > 0) {
    const before = open.length
    await until(() => !!good())
    good()!.click()
    await until(() => open.length < before)
  }
  await until(() => isFinished() && says('All 5 images are judged'))
  close()
  window.fetch = originalFetch
  localStorage.removeItem('user')
  passed.push('a review is finished only when no image is left, not when loading the next ones is slow or fails')
}

async function checkUpload(passed: string[]) {
  const stored = new Map<string, number>()
  // Like the API: a file over the limit is refused by name, a taken name gets a number
  shareApi.uploadFiles = async (_folder, files) => {
    const answer = { uploaded: [] as string[], failed: [] as { filename: string; reason: string }[] }
    for (const file of files) {
      if (file.size > 5) { answer.failed.push({ filename: file.name, reason: 'too large' }); continue }
      const path = `${stored.size}-${file.name}`
      stored.set(path, file.size)
      answer.uploaded.push(path)
    }
    return { ...answer, totalUploaded: answer.uploaded.length, totalFailed: answer.failed.length } as never
  }
  const [good, large] = [new File(['123'], '001.jpg'), new File(['1234567'], '001.jpg')]
  const { paths, failed } = await uploadImages('f', [good, large], () => {})
  assert(paths.has(good) && !paths.has(large) && failed.length === 1, 'The file that failed is the one reported, also when another has its name')
  passed.push('uploads of the same name are not mixed up when one of them fails')
}

async function checkModelFiles(passed: string[]) {
  const model = {
    id: 'm', name: 'best', endpoint_url: modelEndpointUrl('best'), description: 'Finds objects as boxes, 1 classes', is_active: true, is_healthy: true,
    capabilities: { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: true, supports_class_filter: true, output_types: ['bbox'], classes: ['car'] },
  } as unknown as RegisteredModel
  const updates: [string, ModelUpdateRequest][] = []
  modelServerClient.listModels = async () => [{ name: 'best', size_bytes: 1, loaded: true, task: 'detect', classes: ['car'] }]
  modelServerClient.uploadModel = async () => ({ name: 'best', size_bytes: 1, task: 'segment', classes: ['car', 'bus'], endpoint_url: '' })
  byomClient.updateModel = async (id, update) => { updates.push([id, update]); return model }
  let refreshed = 0
  const { host, close } = show(<ModelFiles registered={[model]} onRegistered={() => { refreshed += 1 }} />)
  await until(() => !!host.querySelector('input[type=file]'))
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!
  const chosen = new DataTransfer()
  chosen.items.add(new File(['x'], 'best.pt'))
  input.files = chosen.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await until(() => host.textContent!.includes('best is replaced'))
  const [id, update] = updates[0] ?? []
  assert(id === 'm' && update?.endpoint_config?.api_format === 'standard', 'The server asks the new file what it can do')
  assert(update.description === 'Finds objects with their outline, 2 classes' && refreshed === 1, 'Its description and the list on the page follow')
  close()
  passed.push('replacing a model file updates the classes of the registered model')

  const added: ModelRegistrationRequest[] = []
  byomClient.registerModel = async (request) => { added.push(request); return model }
  const unused = show(<ModelFiles registered={[]} onRegistered={() => {}} />)
  await until(() => !!unused.host.querySelector('[aria-label="Use best for annotating"]'))
  unused.host.querySelector<HTMLButtonElement>('[aria-label="Use best for annotating"]')!.click()
  await until(() => added.length === 1)
  assert(added[0].endpoint_config?.api_format === 'standard' && !added[0].endpoint_config.response_mapping && !added[0].capabilities, 'It is registered by the standard, and the server asks it for the rest')
  unused.close()
  passed.push('a model file is registered by the standard')

  const asAnnotator = { user: { id: 'v', role: 'annotator' }, isAuthenticated: true } as never
  byomClient.listModels = async () => ({ models: [model], total: 1 })
  modelServerClient.listModels = async () => [{ name: 'new', size_bytes: 1, loaded: true, task: 'detect', classes: ['car'] }]
  const offers = async (value: typeof auth) => {
    const page = show(<ModelConfigPage />, value)
    const find = (label: string) => page.host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
    const menu = () => document.querySelector('[role=menu]')
    /** Deleting is behind the three dots of a row. */
    const canDelete = async (name: string) => {
      const dots = find(`Actions for ${name}`)
      if (!dots) return false
      dots.click()
      await until(() => !!menu())
      const isOffered = menu()!.textContent!.includes('Delete')
      dots.click()
      await until(() => !menu())
      return isOffered
    }
    await until(() => !!find('Check best') && page.host.textContent!.includes('1 class, 1 B'))
    const offered = [!!page.button('Register model'), await canDelete('best'), !!find('Use new for annotating'), !!page.host.querySelector('input[type=file]'), await canDelete('new')]
    page.close()
    return offered
  }
  assert((await offers(auth)).every(Boolean), 'An admin can add and delete models and files')
  assert(!(await offers(asAnnotator)).some(Boolean), 'Nobody else is offered to add or delete a model or file')
  for (const [value, says] of [[auth, 'Register one first.Go to Models'], [asAnnotator, 'Ask an admin to add one.']] as const) {
    const page = show(<NoModel title="No model">Register one first.</NoModel>, value)
    await until(() => page.host.textContent!.includes(`No model${says}`))
    assert(!!page.host.querySelector('a') === (value === auth), 'Only an admin is sent to the page to register a model')
    page.close()
  }
  passed.push('people who are not admins see and check the models, but are not offered to add or delete them')
}

async function checkRegister(passed: string[]) {
  const sent: ModelRegistrationRequest[] = []
  const asked: string[] = []
  const done: string[] = []
  const info = { name: 'street', kind: 'objects' as const, labels: ['car'], outlines: true }
  byomClient.look = async (address, token) => { asked.push(`${address} ${token}`); return info }
  byomClient.registerModel = async (request) => { sent.push(request); return { id: 'm', name: request.name } as RegisteredModel }
  byomClient.tryModel = async () => ({ found: { num_objects: 1, boxes: [[1, 1, 5, 5]], scores: [0.9], masks: [], labels: ['car'], processing_time_ms: 1 }, classified: null, problem: null, took_ms: 12 })

  const page = show(<RegisterModelDialog isOpen onClose={() => {}} onSaved={({ id }) => done.push(id)} />)
  await until(() => !!document.querySelector('[role=dialog]'))
  const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
  const says = (text: string) => dialog.textContent!.includes(text)
  const press = (text: string) => [...dialog.querySelectorAll('button')].find((button) => button.textContent!.includes(text))!.click()
  const field = (label: string) => [...dialog.querySelectorAll('label')].find((candidate) => candidate.textContent!.startsWith(label))!.control as HTMLInputElement
  const type = (label: string, value: string) => {
    const input = field(label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const choose = (kind: string) => dialog.querySelector<HTMLInputElement>(`input[value=${kind}]`)!.click()
  assert(dialog.querySelectorAll('input[type=radio][name=model-kind]').length === 5, 'There are five kinds of models')
  await until(() => document.activeElement === dialog.querySelector('input[value=detector]'))

  type('Curl command', "curl -X POST 'http://old:1/v2/detect' -H 'X-API-Key: hush' -F 'file=@a.jpg'")
  await until(() => says('needs a small server in between'))
  assert(field('Address').value === '' && says('http://old:1/v2/detect') && !dialog.querySelector('pre')!.textContent!.includes('hush'), 'A command for another API goes into the prompt, without its key')

  type('Curl command', "curl 'http://a:1/street/predict' -H 'Authorization: Bearer abc' -F 'image=@a.jpg'")
  await until(() => field('Address').value === 'http://a:1/street')
  assert(field('Access token').value === 'abc', 'Address and token are filled in from a command')
  await until(() => says("curl -X POST 'http://a:1/street/predict'"))
  const shown = [...dialog.querySelectorAll('pre')].map((block) => block.textContent).join()
  assert(shown.includes('Bearer $TOKEN') && !shown.includes('abc') && !shown.includes('"polygon"'), 'The command that is shown has the address but not the token')

  press('Register model')
  await until(() => says('another kind: Instance segmentation'))
  assert(sent.length === 0, 'A model of another kind is not registered')
  press('Choose Instance segmentation')
  await until(() => says('"polygon"') && !says('another kind'))

  const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 8 })
  const photo = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)))
  const files = new DataTransfer()
  files.items.add(new File([photo], 'a.png', { type: 'image/png' }))
  const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!
  input.files = files.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await until(() => says('Found 1 car.'))
  assert(!!dialog.querySelector('svg rect') && field('Name').value === 'street', 'What it found is drawn, and the model names itself')
  type('Address', 'http://b:1')
  await until(() => !says('Found 1 car.'))
  press('Try again')
  await until(() => says('Found 1 car.'))
  assert(!says('Try again') && asked.at(-1) === 'http://b:1 abc' && sent.length === 0, 'The same photo is tried at the new address')
  passed.push('a model is tried before it is registered, and the answer of one address is not shown for another')

  press('Register model')
  await until(() => done.length === 1)
  assert(asked.at(-1) === 'http://b:1 abc' && sent[0].endpoint_url === 'http://b:1' && sent[0].endpoint_config?.api_format === 'standard' && !sent[0].capabilities, 'It is registered by the standard')
  await until(() => field('Access token').value === '')

  choose('sam3')
  await until(() => says('text_prompt=car'))
  type('Address', 'http://s:1/api/v1/sam3')
  type('Name', 'SAM3 two')
  await until(() => says("http://s:1/api/v1/sam3/inference/bbox"))
  press('Register model')
  await until(() => sent.length === 2)
  assert(sent[1].endpoint_config?.api_format === 'sam3' && sent[1].capabilities?.supports_bbox_prompt, 'SAM3 is asked the way this app asks its own')
  await until(() => field('Name').value === '')

  choose('visionLlm')
  await until(() => says('Model name'))
  type('Curl command', `curl http://c:1/v1/chat/completions -H "Authorization: Bearer $KEY" -d '{"model": "gemini-4"}'`)
  await until(() => field('Model name').value === 'gemini-4' && field('Address').value === 'http://c:1/v1')
  type('Name', 'Gemini')
  await until(() => field('Name').value === 'Gemini')
  press('Register model')
  await until(() => sent.length === 3)
  const { api_format, model_name, coordinate_format } = sent[2].endpoint_config!
  assert(api_format === 'openai_chat' && model_name === 'gemini-4' && coordinate_format === 'yxyx_1000' && !sent[2].auth_token, 'A vision LLM is read from a command too, and a placeholder is no token')
  page.close()
  passed.push('a model is registered from a curl command, and only as the kind that it is')
}

async function checkEdit(passed: string[]) {
  const changes: ModelUpdateRequest[] = []
  const looked: unknown[][] = []
  byomClient.updateModel = async (id, change) => { changes.push(change); return { id, name: change.name ?? 'cars' } as RegisteredModel }
  byomClient.look = async (...asked) => { looked.push(asked); return { name: 'cars', kind: 'objects', labels: ['car'], outlines: true } }
  const boxes = { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: true, supports_class_filter: true, supports_classification: false, output_types: ['bbox'] }
  const standard = { id: 'm', name: 'cars', endpoint_url: 'http://a:1/cars', api_format: 'standard', endpoint_config: { api_format: 'standard' }, has_token: true, capabilities: boxes, description: null, is_active: true, is_healthy: true } as RegisteredModel

  const open = async (model: RegisteredModel) => {
    const saved: boolean[] = []
    const page = show(<RegisterModelDialog model={model} isOpen onClose={() => {}} onSaved={(_, isOtherServer) => saved.push(isOtherServer)} />)
    await until(() => !!document.querySelector('[role=dialog]'))
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
    const field = (label: string) => [...dialog.querySelectorAll('label')].find((candidate) => candidate.textContent!.startsWith(label))?.control as HTMLInputElement | undefined
    return {
      saved, field, close: page.close,
      kinds: () => dialog.querySelectorAll('input[name=model-kind]').length,
      kind: () => dialog.querySelector<HTMLInputElement>('input[name=model-kind]:checked')?.value,
      choose: (kind: string) => dialog.querySelector<HTMLInputElement>(`input[value=${kind}]`)!.click(),
      says: (text: string) => dialog.textContent!.includes(text),
      save: () => dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click(),
      type: (label: string, value: string) => {
        const input = field(label)!
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      },
    }
  }

  const named = await open(standard)
  assert(named.kind() === 'detector' && named.field('Address')!.value === 'http://a:1/cars' && named.field('Access token')!.value === '' && named.says('One is stored'), 'The form starts from what is registered, without the token')
  named.type('Name', 'cars two')
  await until(() => named.field('Name')!.value === 'cars two')
  named.save()
  await until(() => named.saved.length === 1)
  assert(JSON.stringify(changes) === '[{"name":"cars two"}]' && looked.length === 0 && !named.saved[0], 'A name is changed without asking the server')
  named.close()

  const moved = await open(standard)
  moved.type('Address', 'http://b:1/cars')
  await until(() => moved.says('is removed'))
  moved.save()
  await until(() => moved.says('another kind: Instance segmentation'))
  assert(changes.length === 1 && JSON.stringify(looked[0]) === '["http://b:1/cars",null,"m"]', 'A new server is asked first')
  moved.choose('segmenter')
  await until(() => moved.kind() === 'segmenter')
  moved.save()
  await until(() => moved.saved.length === 1)
  assert(JSON.stringify(changes[1]) === '{"endpoint_url":"http://b:1/cars","endpoint_config":{"api_format":"standard"}}' && moved.saved[0], 'Address and kind are changed together')
  moved.close()

  const llm = await open({ ...standard, api_format: 'openai_chat', endpoint_config: { api_format: 'openai_chat', model_name: 'qwen3', coordinate_format: 'xyxy_1000', max_image_side: 2048 } })
  assert(llm.kind() === 'visionLlm' && llm.field('Model name')!.value === 'qwen3', 'A vision LLM shows its model')
  llm.type('Model name', 'gemini-4')
  await until(() => llm.field('Model name')!.value === 'gemini-4')
  llm.save()
  await until(() => llm.saved.length === 1)
  const { endpoint_config, ...others } = changes[2]
  assert(endpoint_config?.model_name === 'gemini-4' && endpoint_config.coordinate_format === 'yxyx_1000' && endpoint_config.max_image_side === 2048 && Object.keys(others).length === 0, 'What the form does not show is kept')
  llm.close()

  const mapped = await open({ ...standard, api_format: 'multipart', endpoint_config: { inference_path: '/v1/detect' } })
  assert(mapped.kinds() === 5 && !mapped.kind() && mapped.says('settings of its own') && !mapped.field('Curl command'), 'A model with mapped fields has no kind and keeps its settings')
  mapped.type('Access token', 'new')
  await until(() => mapped.field('Access token')!.value === 'new')
  mapped.save()
  await until(() => mapped.saved.length === 1)
  assert(JSON.stringify(changes[3]) === '{"auth_token":"new"}', 'Only the token is changed')
  mapped.close()

  const file = await open({ ...standard, endpoint_url: modelEndpointUrl('best') })
  assert(file.kinds() === 0 && !file.field('Address') && !file.field('Access token') && !!file.field('Name'), 'Of a file of this app only the words can be changed')
  file.close()
  passed.push('a registered model is changed, and only what is different is sent')
}

async function checkSets(passed: string[]) {
  function Sets() {
    const set = useAnnotateSet({ projectId: '1', wanted: { request: { job_image_ids: [] }, origin: { name: '', why: '' } }, buildShareUrl: () => location.href })
    return <SetsButton set={set} canAnnotate />
  }
  const before = '2027-01-01T00:00:00Z'
  const made = (name: string, isOpen: boolean, can_manage: boolean): SetInfo => ({
    id: name, project_id: 1, name, image_count: 2, added_count: 0, opened_count: 0, made_by: 'Ana', is_mine: can_manage, can_manage,
    created_at: before, changed_at: before, kept_until: isOpen ? new Date(Date.now() + 1e9).toISOString() : null, archived_at: isOpen ? null : before,
  })
  let sets: SetInfo[] = []
  const deleted: string[][] = []
  let answer = () => {}
  setsApi.list = async () => ({ sets, limit: 200, can_change_limit: false })
  setsApi.deleteSeveral = async (_project, ids) => {
    deleted.push(ids)
    await new Promise<void>((resolve) => { answer = resolve })
    sets = sets.filter(({ id }) => !ids.includes(id))
  }
  setsApi.archive = async (_project, id) => {
    if (id === 'gone') throw { response: { status: 404, data: { message: 'This set is not there any more.' } } }
    sets = sets.map((set) => (set.id === id ? { ...set, archived_at: before, kept_until: null } : set))
    return sets.find((set) => set.id === id)!
  }
  const open = async (theirs: SetInfo[]) => {
    sets = theirs
    const page = show(<Sets />)
    const toggle = () => page.host.querySelector<HTMLButtonElement>('[aria-label="All temporary sets"], [aria-label="Archived sets"]')
    await until(() => !!toggle())
    toggle()!.click()
    // It lies at the end of the page, not in the bar of its button
    const menu = () => document.querySelector<HTMLElement>('[role=dialog][aria-label="Temporary sets"]')
    await until(() => !!menu())
    const box = (name: string) => menu()?.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)
    const button = (name: string) => [...(menu()?.querySelectorAll('button') ?? [])].find(({ textContent }) => textContent?.includes(name))
    return { ...page, box, button, menu, status: () => menu()?.querySelector('[role=status]')?.textContent }
  }
  const question = () => document.querySelector<HTMLElement>('[aria-modal=true]')
  const pressDown = (element: Element) => element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))

  // The whole archive, and a slow answer
  const all = await open([made('open', true, true), made('a', false, true), made('b', false, true)])
  all.box('Choose the whole archive')!.click()
  await until(() => all.status() === '2 chosen')
  assert(all.box('Choose a')!.checked && !all.box('Choose open')!.checked, 'The head of the archive chooses what is in it, and nothing else')
  all.button('Delete whole archive')!.click()
  await until(() => !!question())
  assert(deleted.length === 0, 'Nothing is deleted before somebody confirms it')
  pressDown(question()!)
  await settle()
  assert(!!all.menu() && !!question(), 'A press in the question leaves the list and the question open')
  const confirm = [...question()!.querySelectorAll('button')].find(({ textContent }) => textContent === 'Delete 2 lists')!
  confirm.click()
  await until(() => confirm.disabled)
  assert(deleted.join() === 'a,b' && !!all.box('Choose a'), 'They stay in the list until the server has deleted them')
  answer()
  await until(() => !all.box('Choose a') && !question())
  assert(!!all.menu() && !all.status() && !!all.box('Choose open'), 'The list stays open with what is left, and nothing is chosen')
  all.close()

  // Only their own
  const some = await open([made('a', false, true), made('of others', false, false)])
  assert(some.box('Choose of others')!.disabled && !!some.box('Choose of others')!.title, 'What belongs to others cannot be chosen, and says why')
  some.button('Delete all of yours')!.click()
  await until(() => !!question())
  assert(question()!.textContent!.includes('Delete this set?'), 'Only the one that is theirs is asked about')
  some.close()
  await until(() => !question())
  const none = await open([made('open', true, false), made('of others', false, false)])
  assert(!none.menu()!.querySelector('input') && !none.button('Delete'), 'Who may delete nothing is offered nothing')
  none.close()

  // Several go to the archive, and one of them cannot
  const failing = await open([made('gone', true, true), made('open', true, true)])
  failing.box('Choose all open sets')!.click()
  await until(() => failing.status() === '2 chosen')
  failing.button('Archive')!.click()
  await until(() => failing.host.textContent!.includes('1 of the 2 sets is not archived. This set is not there any more.'))
  await until(() => failing.status() === '1 chosen')
  await until(() => !!failing.menu()!.querySelector('[aria-label="Bring open back"]'))
  assert(failing.box('Choose gone')!.checked, 'The one that failed stays chosen')
  failing.close()
  passed.push('the whole archive of sets is chosen and deleted after a question, and what could not be archived is told')
}

export async function checkSlowAndFailing(passed: string[]) {
  await checkSets(passed)
  await checkUpload(passed)
  await checkCrops(passed)
  await checkQueue(passed)
  await checkModelFiles(passed)
  await checkRegister(passed)
  await checkEdit(passed)
}
