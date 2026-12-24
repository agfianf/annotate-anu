import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QCItem, QCStats } from './qc-client'
import { ReviewFlow, withUnsaved } from './review-flow.ts'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const item = (key: string): QCItem => ({ item_key: key, image_id: key, job_id: 1, filename: `${key}.jpg`, s3_key: key, width: 4, height: 3, shapes: [] })
const STATS: QCStats = { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 1 }

/** A server with these images. `hold` keeps every vote waiting, `offline` lets them fail. */
function review(count: number, { page = Infinity, isOld = false } = {}) {
  const all = Array.from({ length: count }, (_, index) => item(`p${index + 1}`))
  const votes = new Map<string, string>()
  const log: string[] = []
  const asked: string[] = []
  const events = { failed: 0, missing: 0, linkMissing: 0, settled: 0 }
  const control = { slow: null as Promise<void> | null, offline: false, held: [] as (() => void)[], hold: false, queueFails: false }
  const answer = async (line: string, change: () => void) => {
    log.push(line)
    if (control.hold) await new Promise<void>((resolve) => control.held.push(resolve))
    if (control.offline) throw new Error('Network Error')
    change()
    return { ...STATS, reviewed: votes.size, by_verdict: Object.fromEntries(['good', 'refine', 'bad'].map((verdict) => [verdict, [...votes.values()].filter((vote) => vote.startsWith(verdict)).length])) }
  }
  const flow = new ReviewFlow(
    {
      queue: async (limit, withJudged) => {
        if (control.slow) await control.slow
        if (control.queueFails) throw new Error('Network Error')
        asked.push(`queue ${limit}`)
        const open = all.filter(({ item_key }) => withJudged || !votes.has(item_key))
        return { items: open.slice(0, Math.min(limit, page)), remaining: open.length }
      },
      save: (key, imageId, { verdict, tag }) => {
        assert.equal(imageId, key)
        return answer(`${key} ${verdict}${tag ? ` ${tag}` : ''}`, () => votes.set(key, `${verdict}${tag ? ` ${tag}` : ''}`))
      },
      undo: (key) => answer(`${key} undo`, () => votes.delete(key)),
      find: async (key) => {
        asked.push(`find ${key}`)
        if (control.slow) await control.slow
        return isOld ? undefined : (all.find(({ item_key }) => item_key === key) ?? null)
      },
      stats: async () => ({ ...STATS, reviewed: votes.size }),
    },
    {
      onFailed: () => events.failed++,
      onSettled: () => events.settled++,
      onMissing: (missing) => (events.missing += missing),
      onLinkMissing: () => events.linkMissing++,
    }
  )
  const release = async () => {
    while (control.held.length > 0) {
      control.held.shift()!()
      await tick()
    }
  }
  const at = () => flow.getState().current?.item_key
  return { flow, votes, log, asked, events, control, release, at }
}

test('every key goes to the picture that is next, without waiting for the server', async () => {
  const { flow, votes, control, release, at } = review(10)
  await flow.load()
  control.hold = true
  flow.judge('refine')
  flow.judge('good')
  flow.judge('bad')
  assert.equal(at(), 'p4')
  assert.equal(flow.getState().remaining, 7)
  await release()
  assert.deepEqual([...votes], [['p1', 'refine'], ['p2', 'good'], ['p3', 'bad']])
})

test('S, D, D, 1: the reason goes to the picture that needs work, never to a good one', async () => {
  const { flow, votes, log, control, release } = review(10)
  await flow.load()
  control.hold = true
  flow.judge('refine')
  flow.judge('good')
  flow.judge('good')
  assert.deepEqual([flow.getState().asking?.item.item_key, flow.getState().asking?.ago], ['p1', 2])
  flow.giveReason('Loose outline')
  await release()
  assert.deepEqual([...votes], [['p1', 'refine Loose outline'], ['p2', 'good'], ['p3', 'good']])
  assert.deepEqual(log.filter((line) => line.startsWith('p1')), ['p1 refine', 'p1 refine Loose outline'])
})

test('S, S, 1: the reason goes to the last of the two', async () => {
  const { flow, votes } = review(10)
  await flow.load()
  flow.judge('refine')
  flow.judge('bad')
  flow.giveReason('Wrong label')
  await tick()
  await tick()
  assert.deepEqual([...votes], [['p1', 'refine'], ['p2', 'bad Wrong label']])
})

test('the same reason once more takes it away', async () => {
  const { flow, votes } = review(3)
  await flow.load()
  flow.judge('refine')
  flow.giveReason('Wrong label')
  flow.giveReason('Extra object')
  assert.equal(flow.getState().asking?.vote?.tag, 'Extra object')
  flow.giveReason('Extra object')
  await tick()
  await tick()
  assert.deepEqual([...votes], [['p1', 'refine']])
})

test('nothing is asked after good ones only, and a reason then does nothing', async () => {
  const { flow, log } = review(10)
  await flow.load()
  flow.judge('good')
  assert.equal(flow.getState().asking, null)
  flow.giveReason('Loose outline')
  await tick()
  assert.deepEqual(log, ['p1 good'])
})

test('it stops asking once the picture has left the film strip', async () => {
  const { flow } = review(20)
  await flow.load()
  flow.judge('refine')
  for (let count = 0; count < 4; count++) flow.judge('good')
  assert.equal(flow.getState().asking?.item.item_key, 'p1')
  flow.judge('good')
  assert.equal(flow.getState().asking, null)
})

test('verdict, reason and undo of one picture arrive in that order', async () => {
  const { flow, votes, log, control, release, at } = review(5)
  await flow.load()
  control.hold = true
  flow.judge('refine')
  await tick()
  flow.giveReason('Missing object')
  control.held.shift()!()
  await tick()
  flow.undo()
  assert.equal(at(), 'p1')
  assert.equal(flow.getState().asking, null)
  await release()
  assert.deepEqual(log, ['p1 refine', 'p1 refine Missing object', 'p1 undo'])
  assert.deepEqual([votes.size, flow.getState().remaining, flow.getState().pending], [0, 5, 0])
})

test('undo goes back one verdict at a time', async () => {
  const { flow, votes, at } = review(5)
  await flow.load()
  flow.judge('good')
  flow.judge('bad')
  flow.undo()
  assert.equal(at(), 'p2')
  flow.undo()
  assert.equal(at(), 'p1')
  assert.equal(flow.getState().canUndo, false)
  flow.undo()
  await tick()
  await tick()
  assert.equal(votes.size, 0)
})

test('a judged picture can be judged again, and undo brings its first verdict back', async () => {
  const { flow, votes, at } = review(5)
  await flow.load()
  flow.judge('refine')
  flow.giveReason('Wrong label')
  flow.judge('good')
  flow.show('p1')
  assert.deepEqual([at(), flow.getState().revisited?.vote?.tag], ['p1', 'Wrong label'])
  flow.judge('good')
  assert.deepEqual([at(), flow.getState().remaining], ['p3', 3])
  await tick()
  await tick()
  assert.equal(votes.get('p1'), 'good')
  flow.undo()
  assert.equal(at(), 'p1')
  await tick()
  assert.equal(votes.get('p1'), 'refine Wrong label')
  flow.goOn()
  assert.equal(at(), 'p3')
})

test('while a judged picture is open, a reason is about that one', async () => {
  const { flow, votes } = review(5)
  await flow.load()
  flow.judge('refine')
  flow.judge('bad')
  flow.show('p1')
  flow.giveReason('Loose outline')
  await tick()
  await tick()
  assert.deepEqual([...votes], [['p1', 'refine Loose outline'], ['p2', 'bad']])
  flow.judge('good')
  flow.show('p1')
  assert.equal(flow.getState().asking, null)
})

test('the same verdict again keeps the reason and sends nothing', async () => {
  const { flow, votes, log } = review(5)
  await flow.load()
  flow.judge('refine')
  flow.giveReason('Loose outline')
  await tick()
  await tick()
  const before = log.length
  flow.show('p1')
  flow.judge('refine')
  await tick()
  assert.deepEqual([votes.get('p1'), log.length], ['refine Loose outline', before])
})

test('the next pictures come before the last one is judged, and none comes back', async () => {
  const { flow, votes, control, release, at } = review(60)
  await flow.load()
  assert.equal(flow.getState().queue.length, 25)
  control.hold = true
  for (let count = 0; count < 22; count++) flow.judge('good')
  await tick()
  const { queue, remaining } = flow.getState()
  assert.equal(at(), 'p23')
  assert.equal(new Set(queue.map(({ item_key }) => item_key)).size, queue.length)
  assert.ok(queue.length > 5)
  assert.equal(remaining, 38)
  for (let count = 0; count < 38; count++) {
    flow.judge('good')
    await tick()
  }
  await release()
  await tick()
  assert.deepEqual([votes.size, flow.getState().isDone, flow.getState().remaining], [60, true, 0])
})

test('it is not done while the server still has images', async () => {
  const { flow, control, release, votes } = review(4, { page: 2 })
  await flow.load()
  control.hold = true
  flow.judge('good')
  flow.judge('good')
  assert.equal(flow.getState().isDone, false)
  await release()
  await tick()
  assert.equal(flow.getState().current?.item_key, 'p3')
  flow.judge('good')
  await release()
  await tick()
  flow.judge('good')
  await release()
  await tick()
  await tick()
  assert.deepEqual([votes.size, flow.getState().isDone], [4, true])
})

test('what could not be saved is said, counted and sent again', async () => {
  const { flow, votes, events, control, at } = review(5)
  await flow.load()
  flow.setStats(STATS)
  control.offline = true
  flow.judge('refine')
  assert.equal(flow.getState().stats?.by_verdict.refine, 1)
  await tick()
  assert.deepEqual([flow.getState().failed, events.failed, flow.getState().stats?.by_verdict.refine ?? 0], [['p1'], 1, 0])
  assert.equal(at(), 'p2')
  control.offline = false
  flow.retry()
  await tick()
  assert.deepEqual([flow.getState().failed, votes.get('p1'), flow.getState().stats?.by_verdict.refine], [[], 'refine', 1])
})

test('images whose verdict was taken back in the results come first', async () => {
  const { flow, votes, events, at } = review(40)
  await flow.load()
  for (let count = 0; count < 10; count++) flow.judge('good')
  await tick()
  await tick()
  await tick()
  assert.deepEqual(await flow.takeBack(['p4', 'p7']), ['p4', 'p7'])
  assert.equal(votes.has('p4'), false)
  await flow.bringBack(['p7', 'p4'])
  assert.deepEqual(flow.getState().queue.slice(0, 3).map(({ item_key }) => item_key), ['p7', 'p4', 'p11'])
  assert.equal(flow.getState().remaining, 32)
  await flow.bringBack(['gone'])
  assert.deepEqual([events.missing, at()], [1, 'p7'])
})

test('an image far back in the review is looked for by itself', async () => {
  const { flow, votes, asked, events, at } = review(400, { page: 200 })
  votes.set('p390', 'bad')
  await flow.load()
  asked.length = 0
  assert.deepEqual(await flow.takeBack(['p390']), ['p390'])
  await flow.bringBack(['p390'])
  assert.deepEqual(asked, ['queue 25', 'find p390'])
  assert.deepEqual([at(), flow.getState().remaining, events.missing], ['p390', 400, 0])
  // Loading again must not count it twice: the server has it among those left.
  await flow.load()
  assert.deepEqual([at(), flow.getState().remaining], ['p390', 400])
  await flow.openLink('p380')
  assert.equal(at(), 'p380')
})

test('an older server cannot look for one image, so its first 200 have to do', async () => {
  const { flow, asked, events, at } = review(400, { page: 200, isOld: true })
  await flow.load()
  asked.length = 0
  await flow.bringBack(['p150', 'p390'])
  assert.deepEqual(asked, ['queue 25', 'find p150', 'find p390', 'queue 200'])
  assert.deepEqual([at(), flow.getState().remaining, events.missing], ['p150', 400, 1])
  await flow.openLink('p180')
  assert.equal(at(), 'p180')
  await flow.openLink('p390')
  assert.equal(events.linkMissing, 1)
})

test('an image from before this visit gets all its objects once it is open', async () => {
  const { flow, votes, asked, at } = review(5)
  votes.set('p2', 'bad')
  await flow.load()
  asked.length = 0
  flow.setEarlier([{ item: { ...item('p2'), filename: 'part', isPartial: true }, vote: { verdict: 'bad', tag: null } }])
  flow.show('p2')
  assert.equal(at(), 'p2')
  await tick()
  assert.deepEqual([asked, flow.getState().current?.filename, flow.getState().revisited?.vote?.verdict], [['find p2'], 'p2.jpg', 'bad'])
})

test('leaving waits for what is on its way, and says when it was not saved', async () => {
  const { flow, votes, control, release } = review(10)
  await flow.load()
  assert.equal(await flow.settle(), true)
  control.hold = true
  flow.judge('good')
  flow.judge('refine')
  flow.giveReason('Wrong label')
  let isSaved: boolean | undefined
  void flow.settle().then((all) => (isSaved = all))
  await tick()
  assert.deepEqual([isSaved, flow.unsaved], [undefined, 2])
  await release()
  await release()
  assert.deepEqual([isSaved, flow.unsaved, votes.get('p2')], [true, 0, 'refine Wrong label'])
  control.hold = false
  control.offline = true
  flow.judge('bad')
  assert.equal(await flow.settle(), false)
  control.offline = false
  flow.retry()
  assert.equal(await flow.settle(), true)
  assert.equal(votes.get('p3'), 'bad')
})

test('what is given up is not sent later', async () => {
  const { flow, votes, log, events, control, release } = review(10)
  await flow.load()
  control.offline = true
  flow.judge('good')
  await tick()
  control.hold = true
  flow.judge('refine')
  flow.giveReason('Wrong label')
  flow.discard()
  const sent = log.length
  await release()
  control.offline = false
  flow.retry()
  await tick()
  assert.deepEqual([log.length, votes.size, flow.unsaved, events.failed], [sent, 0, 0, 1])
})

test('a load that fails says so, and the images it had stay', async () => {
  const { flow, control, at } = review(5)
  control.queueFails = true
  assert.equal(await flow.load(), false)
  assert.ok(flow.getState().loadError)
  assert.equal(flow.getState().isDone, false)
  control.queueFails = false
  assert.equal(await flow.load(), true)
  assert.deepEqual([flow.getState().loadError, at()], [null, 'p1'])
})

test('people who may only look walk through the images and judge nothing', async () => {
  const { flow, log, at } = review(3)
  flow.setLookOnly(true)
  await flow.load()
  flow.move(-1)
  flow.move(1)
  assert.equal(at(), 'p2')
  flow.judge('good')
  flow.move(1)
  flow.move(1)
  assert.deepEqual([at(), log], ['p3', []])
})

test('a link opens an image that was judged before', async () => {
  const { flow, votes, events, at } = review(5)
  votes.set('p2', 'bad')
  await flow.load()
  await flow.openLink('p2')
  assert.deepEqual([at(), flow.getState().revisited?.vote], ['p2', null])
  flow.judge('good')
  assert.deepEqual([at(), flow.getState().remaining], ['p1', 4])
  await tick()
  assert.equal(votes.get('p2'), 'good')
  await flow.openLink('unknown')
  assert.equal(events.linkMissing, 1)
})

test('counts include votes on their way', () => {
  const stats = { ...STATS, by_verdict: { good: 2, bad: 1 }, reviewed: 3 }
  const good = { verdict: 'good' as const, tag: null }
  const bad = { verdict: 'bad' as const, tag: null }
  assert.deepEqual(withUnsaved(stats, [{ wanted: good, saved: null }, { wanted: good, saved: bad }, { wanted: null, saved: good }])?.by_verdict, { good: 3, bad: 0 })
})

/** Holds every answer until it is let go. */
const gate = () => {
  let open = () => {}
  const slow = new Promise<void>((resolve) => (open = resolve))
  return { slow, open }
}

test('nothing can be judged until the images to judge again are there', async () => {
  const { flow, votes, log, control, at } = review(40)
  await flow.load()
  for (let count = 0; count < 3; count++) flow.judge('good')
  await tick()
  await tick()
  assert.equal(at(), 'p4')
  await flow.takeBack(['p2'])
  log.length = 0
  const { slow, open } = gate()
  control.slow = slow
  const isBack = flow.bringBack(['p2'])
  assert.deepEqual([at(), flow.getState().isDone, flow.getState().canUndo, flow.getState().asking], [undefined, false, false, null])
  flow.judge('bad')
  flow.undo()
  control.slow = null
  open()
  assert.equal(await isBack, true)
  assert.deepEqual([at(), log, votes.has('p4')], ['p2', [], false])
  flow.judge('bad')
  assert.equal(at(), 'p4')
  await tick()
  assert.deepEqual(log, ['p2 bad'])
})

test('when the images to judge again cannot be loaded, the person goes on, and they come up without pushing in', async () => {
  const { flow, control, at } = review(40)
  await flow.load()
  for (let count = 0; count < 3; count++) flow.judge('good')
  await tick()
  await tick()
  await flow.takeBack(['p2'])
  control.queueFails = true
  assert.equal(await flow.bringBack(['p2']), false)
  assert.equal(at(), 'p4')
  flow.judge('good')
  assert.equal(at(), 'p5')
  control.queueFails = false
  await flow.load()
  assert.deepEqual(flow.getState().queue.slice(0, 3).map(({ item_key }) => item_key), ['p5', 'p2', 'p6'])
})

test('nothing is on screen until the image of a link is there', async () => {
  const { flow, votes, control, at } = review(5)
  votes.set('p3', 'bad')
  flow.setLink('p3')
  control.queueFails = true
  assert.equal(await flow.load(), false)
  assert.ok(flow.getState().loadError)
  control.queueFails = false
  const seen = new Set<string | undefined>()
  flow.subscribe(() => seen.add(at()))
  await flow.load()
  assert.deepEqual([...seen], [undefined, 'p3'])
  const { slow, open } = gate()
  control.slow = slow
  const isOpen = flow.openLink('gone')
  assert.equal(at(), undefined)
  flow.judge('good')
  open()
  await isOpen
  assert.deepEqual([at(), votes.get('p3')], ['p3', 'bad'])
})

test('how many are left is not known before the server said so', async () => {
  const { flow, control } = review(5)
  control.queueFails = true
  await flow.load()
  assert.equal(flow.getState().remaining, null)
  control.queueFails = false
  await flow.load()
  control.queueFails = true
  await flow.load()
  assert.equal(flow.getState().remaining, 5)
})
