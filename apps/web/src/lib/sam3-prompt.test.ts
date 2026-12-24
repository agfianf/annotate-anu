import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreparedImages, sendPrompt } from './sam3-prompt.ts'

const file = new File(['pixels'], 'cat.jpg', { type: 'image/jpeg' })
const failure = (status: number) => Object.assign(new Error(`status ${status}`), { response: { status } })

/** Answers each request with the next of the given results and records what was sent. */
function server(...answers: Array<string | Error>) {
  const requests: Array<Record<string, FormDataEntryValue>> = []
  const post = async (form: FormData) => {
    requests.push(Object.fromEntries(form))
    const answer = answers.shift()!
    if (answer instanceof Error) throw answer
    return answer
  }
  return { post, requests }
}

test('a prompt without a key sends the image and leaves out what is not set', async () => {
  const { post, requests } = server('found')
  assert.equal(await sendPrompt(post, { image: file, text_prompt: 'cat', threshold: 0, mask_threshold: undefined, bounding_boxes: [[1, 2, 3, 4, 1]] }), 'found')
  assert.equal(requests.length, 1)
  assert.equal((requests[0].image as File).name, 'cat.jpg')
  assert.deepEqual({ ...requests[0], image: null }, { image: null, text_prompt: 'cat', threshold: '0', bounding_boxes: '[[1,2,3,4,1]]' })
})

test('a prompt with a key does not even load the image', async () => {
  const { post, requests } = server('found')
  await sendPrompt(post, { image: () => assert.fail('the image was loaded'), image_key: 'abc', points: [[5, 6]] })
  assert.deepEqual(requests, [{ image_key: 'abc', points: '[[5,6]]' }])
})

test('an expired key (409) sends the same prompt again with the image', async () => {
  const { post, requests } = server(failure(409), 'found')
  assert.equal(await sendPrompt(post, { image: async () => file, image_key: 'old', text_prompt: 'cat' }), 'found')
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0], { image_key: 'old', text_prompt: 'cat' })
  assert.equal('image_key' in requests[1], false)
  assert.equal(requests[1].text_prompt, 'cat')
  assert.equal((requests[1].image as File).size, file.size)
})

test('other failures are passed on, also those of the second attempt', async () => {
  const broken = server(failure(500))
  await assert.rejects(sendPrompt(broken.post, { image: file, image_key: 'abc' }), /status 500/)
  assert.equal(broken.requests.length, 1)
  const twice = server(failure(409), failure(409))
  await assert.rejects(sendPrompt(twice.post, { image: file, image_key: 'abc' }), /status 409/)
  assert.equal(twice.requests.length, 2)
})

test('an image is prepared once for each kind of prompt', async () => {
  const images = new PreparedImages()
  let sent = 0
  const send = async () => `key ${++sent}`
  images.prepare('points', 'a', send)
  images.prepare('points', 'a', send)
  images.prepare('boxes', 'a', send)
  assert.equal(await images.key('points', 'a'), 'key 1')
  assert.equal(await images.key('boxes', 'a'), 'key 2')
  assert.equal(await images.key('points', 'b'), undefined)
})

test('a failed or aborted preparation is silent, gives no key and can be repeated', async () => {
  const images = new PreparedImages()
  images.prepare('points', 'a', async () => { throw new Error('aborted') })
  assert.equal(await images.key('points', 'a'), undefined)
  images.prepare('points', 'a', async () => 'key')
  assert.equal(await images.key('points', 'a'), 'key')
})

test('an image is prepared again after so many others that the server has dropped it', async () => {
  const images = new PreparedImages()
  let sent = 0
  for (const id of ['a', 'b', 'c', 'd', 'e', 'a', 'e']) images.prepare('boxes', id, async () => `key ${++sent}`)
  assert.equal(sent, 6)
  assert.equal(await images.key('boxes', 'a'), 'key 6')
})
