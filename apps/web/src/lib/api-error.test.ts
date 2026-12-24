import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeServiceError, takesNoMoreRequests } from './api-error.ts'

Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const answered = (status: number, data?: unknown) => Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status, data } })

test('names the service and gives its reason', () => {
  assert.equal(describeServiceError(answered(502, { message: 'The image is too large' }), 'SAM3'), 'SAM3: The image is too large')
  assert.equal(describeServiceError(answered(400, { detail: 'No prompt' }), 'YOLO'), 'YOLO: No prompt')
  assert.equal(describeServiceError(answered(502, { detail: 'Model YOLO could not be reached' }), 'YOLO'), 'Model YOLO could not be reached', 'its name once is enough')
})

test('never shows the wording of the HTTP client', () => {
  assert.equal(describeServiceError(answered(500), 'SAM3'), 'SAM3 answered with an error (500) and gave no reason.')
  assert.equal(describeServiceError(answered(422, { detail: [{ loc: ['image'] }] }), 'SAM3'), 'SAM3 answered with an error (422) and gave no reason.')
  assert.equal(describeServiceError(Object.assign(new Error('Network Error'), { isAxiosError: true, code: 'ERR_NETWORK' }), 'SAM3'), 'SAM3 did not answer. It may be restarting.')
})

test('keeps messages written for the user', () => {
  assert.equal(describeServiceError(new Error('Model YOLO does not support text prompts'), 'YOLO'), 'Model YOLO does not support text prompts')
  assert.equal(describeServiceError(undefined, 'SAM3'), 'SAM3 could not be asked.')
})

test('without a name it speaks of the server, and gives its reason alone', () => {
  assert.equal(describeServiceError(answered(404, { message: 'Job not found' })), 'Job not found')
  assert.equal(describeServiceError(answered(500)), 'The server answered with an error (500) and gave no reason.')
})

test('sees through the client that asks a model by way of the server', () => {
  const wrapped = (cause: unknown) => new Error('The model request failed.', { cause })
  assert.equal(describeServiceError(wrapped(answered(502, { message: 'Out of memory' })), 'YOLO'), 'YOLO: Out of memory')
  assert.equal(describeServiceError(wrapped(Object.assign(new Error('Network Error'), { isAxiosError: true })), 'YOLO'), 'The server did not answer. It may be restarting.')
  assert.equal(describeServiceError(new TypeError('Failed to fetch'), 'Moondream'), 'Moondream did not answer. It may be restarting.')
})

test('knows a model that takes no more requests, asked directly or by way of the server', () => {
  assert.equal(takesNoMoreRequests(answered(429)), true)
  assert.equal(takesNoMoreRequests(new Error('Try again in 7 seconds', { cause: answered(429) })), true)
  assert.equal(takesNoMoreRequests(new Error('no credit or quota left', { cause: answered(402) })), true)
  for (const other of [answered(502), new Error('no', { cause: answered(504) }), new Error('no'), undefined]) assert.equal(takesNoMoreRequests(other), false)
})
