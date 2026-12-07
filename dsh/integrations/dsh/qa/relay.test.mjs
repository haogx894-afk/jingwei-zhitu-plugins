import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { createRelay } from '../plugin/relay.js'

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = server => new Promise(resolve => server.close(resolve))

test('Host relay keeps GIS credentials private and preserves request boundaries', async t => {
  let seen, finishOld
  const upstream = createServer((req, res) => {
    seen = { path: req.url, headers: req.headers }
    if (req.url === '/api/auth/login') { res.setHeader('Set-Cookie', 'session=synthetic-secret; HttpOnly; Secure'); res.end('{}'); return }
    if (req.url.endsWith('/harness/invalid')) { res.writeHead(422, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ detail: [{ loc: ['body', 'text'], msg: 'String should have at most 33554432 characters', input: 'private-project-must-not-escape' }] })); return }
    if (req.url === '/api/gis/slow') { finishOld = () => { res.writeHead(401); res.end('{}') }; return }
    if (req.url === '/api/gis/redirect') { res.writeHead(302, { Location: 'https://foreign.example/private' }); res.end(); return }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ authenticated: req.headers.cookie === 'session=synthetic-secret' }))
  })
  const backend = await listen(upstream)
  const abort = new AbortController(), peer = { id: 'test-peer', signal: abort.signal }
  const relay = createRelay({ backend })
  relay.setControl({ hasPeerBinding: () => false, tokenFor: (_p, _w, client) => client === 'right-client' ? 'host-owned-token' : undefined,
    handle: async (_p, _a, data) => data })
  const host = createServer((req, res) => void relay.handle(req, res, peer))
  const origin = await listen(host)
  t.after(async () => { relay.dispose(); host.closeAllConnections(); upstream.closeAllConnections(); await Promise.all([close(host), close(upstream)]) })
  const old = fetch(origin + '/jwzt/api/gis/slow')
  while (!finishOld) await new Promise(resolve => setImmediate(resolve))
  const login = await fetch(origin + '/jwzt/api/auth/login', { method: 'POST', body: '{}' })
  assert.equal(login.headers.get('set-cookie'), null)
  await assert.rejects(relay.backendRequest(peer, '/api/gis/workspaces/00000000-0000-4000-a000-000000000000/harness/invalid'), error => /body.text: String should/.test(error.message) && !error.message.includes('private-project'))
  finishOld(); await old
  let response = await fetch(origin + '/jwzt/api/auth/me', { headers: { Cookie: 'session=browser-injected' } })
  assert.equal((await response.json()).authenticated, true, 'late pre-login 401 must not erase new credentials')
  assert.equal(seen.headers.cookie, 'session=synthetic-secret')
  await fetch(origin + '/jwzt/api/gis/workspaces/00000000-0000-4000-a000-000000000000/project', { headers: { 'X-Jwzt-Client': 'right-client', 'X-Jwzt-Binding': 'browser-forgery' } })
  assert.equal(seen.headers['x-jwzt-binding'], 'host-owned-token')
  await fetch(origin + '/jwzt/api/gis/workspaces/00000000-0000-4000-a000-000000000000/project', { headers: { 'X-Jwzt-Client': 'wrong-client', 'X-Jwzt-Binding': 'browser-forgery' } })
  assert.equal(seen.headers['x-jwzt-binding'], undefined)
  assert.equal((await fetch(origin + '/jwzt/api/gis/redirect')).status, 502)
  assert.equal((await fetch(origin + '/jwzt/api/admin/users')).status, 404)
  assert.equal((await fetch(origin + '/jwzt/api/gis/workspaces/test/harness/binding')).status, 403)
  assert.equal((await fetch(origin + '/jwzt/api/gis/workspaces/test/v1/chat/completions')).status, 403)
  const payload = { name: '中文边界🌏', text: '资料'.repeat(10000) }, bytes = Buffer.from(JSON.stringify(payload))
  const decoded = await new Promise((resolve, reject) => {
    const req = request(origin + '/jwzt/control/bind', { method: 'POST' }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks))))
    })
    req.on('error', reject)
    // Deliberately split the first Chinese UTF-8 sequence between writes.
    const split = bytes.indexOf(Buffer.from('中')) + 1
    req.write(bytes.subarray(0, split)); setImmediate(() => req.end(bytes.subarray(split)))
  })
  assert.deepEqual(decoded, payload)
  abort.abort()
  response = await fetch(origin + '/jwzt/api/auth/me')
  assert.equal(response.status, 401)
})

test('fixed backend rejects arbitrary origins and credentials', () => {
  for (const backend of ['http://remote.example', 'https://u:p@example.com', 'https://example.com/path', 'https://example.com/?token=x']) {
    assert.throws(() => createRelay({ backend }))
  }
})

test('plugin disposal aborts an in-flight backend heartbeat instead of waiting 30 seconds', async t => {
  let arrived
  const started = new Promise(resolve => { arrived = resolve })
  const upstream = createServer((req, res) => {
    if (req.url === '/api/auth/login') { res.setHeader('Set-Cookie', 'session=test; HttpOnly'); res.end('{}') }
    else arrived()
  })
  const backend = await listen(upstream)
  const peer = { id: 'owner', signal: new AbortController().signal }
  const relay = createRelay({ backend })
  const host = createServer((req, res) => void relay.handle(req, res, peer))
  const origin = await listen(host)
  t.after(async () => { relay.dispose(); host.closeAllConnections(); upstream.closeAllConnections(); await Promise.all([close(host), close(upstream)]) })
  await fetch(origin + '/jwzt/api/auth/login', { method: 'POST', body: '{}' })
  const pending = relay.backendRequest(peer, '/api/gis/workspaces/00000000-0000-4000-a000-000000000001/harness/heartbeat', { method: 'POST', body: {} })
  const rejected = assert.rejects(pending, error => error.name === 'AbortError')
  await started; relay.dispose(); await rejected
})
