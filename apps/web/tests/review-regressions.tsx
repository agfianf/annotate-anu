/** Checks of pages whose requests are slow or fail, with the clients replaced by answers given here. */

import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { Toaster } from 'react-hot-toast'
import { NoModel } from '../src/components/explore/ai/AiDialogParts'
import { ModelFiles } from '../src/components/models/ModelFiles'
import { ReviewScreen } from '../src/components/qc/ReviewScreen'
import { ROITileGrid } from '../src/components/qc/ROITileGrid'
import { AuthContext } from '../src/contexts/AuthContext'
import { shareApi, uploadImages } from '../src/features/file-explorer'
import { projectsApi } from '../src/lib/api-client'
import { byomClient } from '../src/lib/byom-client'
import { modelEndpointUrl, modelServerClient } from '../src/lib/model-server-client'
import { qcClient, type QCItem, type QCStats, type ROITile } from '../src/lib/qc-client'
import ModelConfigPage from '../src/pages/ModelConfigPage'
import type { ModelUpdateRequest, RegisteredModel } from '../src/types/byom'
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
  assert(id === 'm' && update?.capabilities?.classes?.join() === 'car,bus' && update.capabilities.output_types.includes('polygon'), 'The registered model takes over what the new file can do')
  assert(update.description === 'Finds objects with their outline, 2 classes' && refreshed === 1, 'Its description and the list on the page follow')
  close()
  passed.push('replacing a model file updates the classes of the registered model')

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

export async function checkSlowAndFailing(passed: string[]) {
  await checkUpload(passed)
  await checkCrops(passed)
  await checkQueue(passed)
  await checkModelFiles(passed)
}
