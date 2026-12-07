import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHandler } from '../local-plugin/index.js'

test('static host routes reject traversal and cross-origin writes', async t => {
  let calls = 0
  const handler = createHandler({ control: { handle: async () => { calls++; return { ok: true } } }, store: {}, sessionExists: () => false })
  const server = createServer((req, res) => handler(req, res, { id: 'test' }))
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => server.close(r)))
  const base = `http://127.0.0.1:${server.address().port}`
  assert.equal((await fetch(base + '/jwzt-local/site/')).status, 200)
  assert.notEqual((await fetch(base + '/jwzt-local/site/%2e%2e%2findex.js')).status, 200)
  assert.equal((await fetch(base + '/jwzt-local/control/bind', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 400)
  assert.equal((await fetch(base + '/jwzt-local/control/bind', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' })).status, 400)
  assert.equal(calls, 0)
  assert.equal((await fetch(base + '/jwzt-local/control/bind', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' })).status, 200)
  assert.equal(calls, 1)
})
