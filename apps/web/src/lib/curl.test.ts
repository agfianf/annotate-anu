import assert from 'node:assert/strict'
import test from 'node:test'
import { exchangesOf } from '../components/models/contract.ts'
import { KINDS } from '../components/models/kinds.ts'
import { addressIn, isCurl, readCurl, withoutSecrets } from './curl.ts'

test('address, token and model come out of a command, however it is written', () => {
  assert.deepEqual(readCurl(`curl -X POST 'https://a.example/v1/predict?x=1' \\\n  -H 'Authorization: Bearer abc.def' \\\n  -F image=@a.jpg`), { url: 'https://a.example/v1/predict', token: 'abc.def' })
  assert.deepEqual(readCurl('$ curl --header="authorization: bearer abc" "http://10.0.0.1:8000/info"'), { url: 'http://10.0.0.1:8000/info', token: 'abc' })
  assert.deepEqual(readCurl('curl.exe -X POST ^\r\n  "http://a:1/v1/chat/completions" ^\r\n -d "{\\"model\\": \\"qwen3-vl:8b\\"}"'), { url: 'http://a:1/v1/chat/completions', modelName: 'qwen3-vl:8b' })
  assert.deepEqual(readCurl('curl -H "Authorization: Bearer $TOKEN" http://a/info'), { url: 'http://a/info' })
  assert.equal(readCurl('https://a.example/predict'), null)
  assert.equal(readCurl('curl --help'), null)
  assert.equal(isCurl('curling'), false)
})

test('the address is what stands in front of a path the app knows', () => {
  assert.equal(addressIn('http://a/models/traffic/predict/', ['/info', '/predict']), 'http://a/models/traffic')
  assert.equal(addressIn('http://a/api/v1/detect', ['/info', '/predict']), null)
})

test('what the dialog shows can be pasted back into it', () => {
  for (const { id } of KINDS) {
    for (const { curl } of exchangesOf(id, { address: 'http://a:1/b/', hasToken: true, modelName: "it's" })) {
      const read = readCurl(curl)!
      assert.equal(read.token, undefined)
      assert.equal(addressIn(read.url, ['/info', '/predict', '/health', '/inference/text', '/inference/bbox', '/models', '/chat/completions']), 'http://a:1/b')
    }
  }
})

test('a command that goes into a prompt has no secrets in it', () => {
  const command = `curl 'https://me:pw1@a.example/x?api_key=s1&size=3' -u me:s2 --cookie "session=s3" -H 'Authorization: Bearer s4' -H "X-API-Key: s5" -F 'token=s6' -F threshold=0.5 -d '{"access_token": "s7", "max_tokens": 100}' -d "{\\"apiKey\\": \\"s8\\"}"`
  const clean = withoutSecrets(command)
  assert.ok(!/s[1-8]\b|pw1/.test(clean), clean)
  for (const kept of ['a.example/x', 'size=3', 'threshold=0.5', '"max_tokens": 100', 'Authorization: Bearer <secret>']) assert.ok(clean.includes(kept), `${kept} in ${clean}`)
})
