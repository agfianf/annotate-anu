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
import { byomClient } from '../src/lib/byom-client'
import { modelEndpointUrl, modelServerClient } from '../src/lib/model-server-client'
import { qcClient, type QCItem, type QCStats, type ROITile } from '../src/lib/qc-client'
import ModelConfigPage from '../src/pages/ModelConfigPage'
import type { ModelUpdateRequest, RegisteredModel } from '../src/types/byom'

interface Tools {
  passed: string[]
  assert: (value: unknown, message: string) => asserts value
  until: (predicate: () => boolean) => Promise<void>
}

const auth = { user: { id: 'u', role: 'admin' }, isAuthenticated: true } as never
const stats: QCStats = { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 1 }
const settle = () => new Promise((resolve) => setTimeout(resolve, 60))

function show(children: ReactNode, value = auth) {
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

async function checkCrops({ passed, assert, until }: Tools) {
  const tile = (label: string, index: number): ROITile => ({
    item_key: `${label}-${index}`, image_id: `${index}`, filename: `${label}-${index}.jpg`, label_id: label, label_name: label, label_color: null, confidence: null,
    crop_url: 'data:,',
  })
  const classes = ['cat', 'dog'].map((label) => ({ label_id: label, label_name: label, label_color: null, count: 2 }))
  const answer = (label: string) => ({ tiles: [tile(label, 0), tile(label, 1)], remaining: 2, classes })
  const waiting: Record<string, { resolve: (value: ReturnType<typeof answer>) => void; reject: (error: Error) => void }> = {}
  qcClient.getROITiles = (_session, label) =>
    label ? new Promise((resolve, reject) => { waiting[label] = { resolve, reject } }) : Promise.resolve(answer('cat'))
  let recorded = 0
  qcClient.recordBulk = async (_session, items) => { recorded += items.length; return { recorded: items.length, stats } }

  const { host, button, close } = show(<ROITileGrid sessionId="s" />)
  const crops = () => host.querySelectorAll('img').length
  const confirm = () => button(' are right') as HTMLButtonElement
  await until(() => !!waiting.cat)
  waiting.cat.resolve(answer('cat'))
  await until(() => crops() === 2)
  button('dog')!.click()
  await until(() => !!waiting.dog)
  assert(crops() === 0 && confirm().disabled, 'No crop of the old class can be judged while another class loads')
  waiting.dog.reject(new Error('down'))
  await until(() => host.textContent!.includes('Could not load the crops'))
  assert(confirm().disabled, 'Nothing can be confirmed when the crops could not be loaded')
  confirm().click()
  assert(recorded === 0, 'No verdict was saved for crops that are not shown')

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
  assert(crops() === 1 && host.querySelector('img')!.alt.startsWith('dog'), 'A late answer for another class is ignored')
  close()
  passed.push('crops that are not shown, or are of another class, cannot be judged')
}

async function checkQueue({ passed, assert, until }: Tools) {
  const item = (index: number) => ({ item_key: `i${index}`, image_id: `${index}`, filename: `${index}.jpg`, s3_key: '', job_id: null, shapes: [], annotations: [] }) as unknown as QCItem
  qcClient.getSession = async () => ({
    id: 's', project_id: 1, name: 'Review', mode: 'instance', job_id: null, created_by: 'u', created_at: '', stats, config: { replicas: 1, agreement_threshold: 1, max_votes: 1 },
  })
  let open = Array.from({ length: 5 }, (_, index) => item(index))
  let isDown = false
  const page = (items: QCItem[]) => ({ items: items.slice(0, 2), remaining: items.length, mode: 'instance' })
  qcClient.getQueue = async () => { if (isDown) throw new Error('down'); return page(open) }
  qcClient.recordVerdict = async (_session, { item_key }) => { open = open.filter((other) => other.item_key !== item_key); return { stats } }
  qcClient.undo = async (_session, key) => { open = [item(Number(key.slice(1))), ...open]; return { stats } }

  const { host, button, close } = show(<ReviewScreen sessionId="s" />)
  const says = (text: string) => host.textContent!.includes(text)
  await until(() => says('5 left'))
  isDown = true
  button('Good')!.click()
  await until(() => says('4 left'))
  await settle()
  button('Good')!.click()
  await until(() => says('Could not load the images'))
  assert(!says('Nothing left to review'), 'A review with images left is not called finished when they fail to load')
  isDown = false
  button('Try again')!.click()
  await until(() => says('3 left'))

  isDown = true
  button('Undo')!.click()
  await until(() => says('the image could not be loaded'))
  isDown = false

  // The next images arrive only after the last one on screen was judged
  let release = () => {}
  qcClient.getQueue = () => new Promise((resolve) => { release = () => resolve(page(open)) })
  button('Good')!.click()
  await settle()
  button('Good')!.click()
  await until(() => !button('Good'))
  assert(!says('Nothing left to review'), 'A review is not called finished while the next images load')
  release()
  await until(() => !!button('Good'))
  qcClient.getQueue = async () => page(open)
  while (open.length > 0) {
    const before = open.length
    await until(() => !!button('Good') && button('Good')!.getAttribute('aria-disabled') !== 'true')
    button('Good')!.click()
    await until(() => open.length < before)
  }
  await until(() => says('Nothing left to review'))
  close()
  passed.push('a review is finished only when no image is left, not when loading the next ones is slow or fails')
}

async function checkUpload({ passed, assert }: Tools) {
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

async function checkModelFiles({ passed, assert, until }: Tools) {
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
    await until(() => !!page.button('Check') && page.host.textContent!.includes('1 classes, 0.0 MB'))
    const offered = [page.button('Register model'), page.host.querySelector('[aria-label="Delete best"]'), page.button('Use for annotating'), page.host.querySelector('input[type=file]'), page.host.querySelector('[aria-label="Delete the file new"]')]
    page.close()
    return offered.map(Boolean)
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

export async function checkSlowAndFailing(tools: Tools) {
  await checkUpload(tools)
  await checkCrops(tools)
  await checkQueue(tools)
  await checkModelFiles(tools)
}
