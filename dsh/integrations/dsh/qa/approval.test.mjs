import test from 'node:test'
import assert from 'node:assert/strict'
import { createControl } from '../plugin/control.js'

async function setup(t, requestApproval, operation, fetchAsset, approvalPolicy) {
  const abort = new AbortController(), peerAbort = new AbortController()
  const peer = { id: 'owner', signal: peerAbort.signal }
  const data = { sessionId: 'test-session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002' }
  const backendRequest = async (_peer, path) => {
    if (path.endsWith('/binding') || path.endsWith('/heartbeat')) return { id: 'binding', token: 'private-token', expires_at: Date.now() / 1000 + 60 }
    if (path.endsWith('/executions')) return { execute: true, status: 'running' }
    return { status: 'canceled' }
  }
  const control = createControl({ backendRequest, sessionExists: () => true, requestApproval, fetchAsset, approvalPolicy })
  t.after(() => control.dispose())
  await control.handle(peer, 'bind', { ...data, expectedRevision: 1 })
  const agent = { session: { id: data.sessionId } }
  const result = control.execute(operation || { kind: 'command', command: 'stac.collections', params: { url: 'https://example.test/stac' } }, { agent, signal: abort.signal, callId: 'fixed-call' }).catch(e => e)
  const { job } = await control.handle(peer, 'poll', data)
  const request = { ...data, executionId: job.id, review: { request_id: job.id + ':1', network: true, why: 'connects to internet', details: [] } }
  await control.handle(peer, 'start', { ...request, expectedRevision: 1 })
  return { control, peer, request, abort, agent, result }
}

test('one approval is audited against the exact live tool call; duplicate request reuses it', async t => {
  const seen = []
  const x = await setup(t, async req => { seen.push(req); return 'allowed-once' })
  const first = await x.control.handle(x.peer, 'approval', x.request)
  assert.equal(first.allowed, true)
  assert.equal(first.fingerprint.length, 64)
  assert.deepEqual(await x.control.handle(x.peer, 'approval', x.request), first)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].agent, x.agent)
  assert.equal(seen[0].callId, 'fixed-call')
  assert.match(seen[0].reason, /stac.collections/)
  await assert.rejects(x.control.handle(x.peer, 'approval', { ...x.request, review: { ...x.request.review, request_id: 'changed' } }), /其他参数/)
})

for (const outcome of ['rejected', 'cancelled', 'unavailable', 'allow-always']) {
  test(`${outcome} cannot authorize network`, async t => {
    const x = await setup(t, async () => outcome)
    await assert.rejects(x.control.handle(x.peer, 'approval', x.request), outcome === 'rejected' ? /用户或会话策略拒绝/ : /联网未执行/)
  })
}

test('late allow after cancellation cannot grant authority', async t => {
  let answer, entered
  const waiting = new Promise(resolve => { entered = resolve })
  const x = await setup(t, req => new Promise(resolve => { answer = resolve; entered(req) }))
  const approval = x.control.handle(x.peer, 'approval', x.request)
  const req = await waiting
  x.abort.abort()
  assert.equal(req.signal.aborted, true)
  answer('allowed-once')
  await assert.rejects(approval, /联网未执行/)
})


test('DEM bytes require an approved exact job and each asset can be downloaded once', async t => {
  const seen = []
  const op = { kind: 'command', command: 'raster.addDem', params: { urls: ['s3://copernicus-dem-90m/a.tif'], bbox: [116,39,117,40], resolution: 90 } }
  const x = await setup(t, async () => 'allowed-once', op, async (url, options) => {
    seen.push({ url: String(url), options }); return new Response(new Uint8Array([73,73,42,0]))
  })
  const request = { ...x.request, index: 0 }
  await assert.rejects(x.control.handle(x.peer, 'dem-asset', request), /单次批准/)
  assert.equal(seen.length, 0)
  await x.control.handle(x.peer, 'approval', x.request)
  assert.deepEqual([...await x.control.handle(x.peer, 'dem-asset', request)], [73,73,42,0])
  assert.equal(seen[0].url, 'https://copernicus-dem-90m.s3.amazonaws.com/a.tif')
  assert.equal(seen[0].options.redirect, 'error')
  assert.equal(seen[0].options.credentials, 'omit')
  await assert.rejects(x.control.handle(x.peer, 'dem-asset', request), /已经取用/)
  assert.equal(seen.length, 1)
})

test('DEM transfer cannot become a general proxy, or deliver after cancellation', async t => {
  const op = { kind: 'command', command: 'raster.addDem', params: { urls: ['https://localhost/private.tif'] } }
  const x = await setup(t, async () => 'allowed-once', op, async () => { throw Error('must not fetch') })
  await x.control.handle(x.peer, 'approval', x.request)
  await assert.rejects(x.control.handle(x.peer, 'dem-asset', { ...x.request, index: 0 }), /通用网络代理/)
  x.abort.abort()
  await assert.rejects(x.control.handle(x.peer, 'dem-asset', { ...x.request, index: 0 }), /单次批准/)
})

test('cancellation during a DEM response prevents delivery of late bytes', async t => {
  let finish, entered
  const started = new Promise(resolve => { entered = resolve })
  const op = { kind: 'command', command: 'raster.addDem', params: { urls: ['s3://copernicus-dem-90m/a.tif'] } }
  const x = await setup(t, async () => 'allowed-once', op, async () => {
    entered(); return await new Promise(resolve => { finish = resolve })
  })
  await x.control.handle(x.peer, 'approval', x.request)
  const downloaded = x.control.handle(x.peer, 'dem-asset', { ...x.request, index: 0 })
  await started; x.abort.abort()
  finish(new Response(new Uint8Array([73,73,42,0])))
  await assert.rejects(downloaded, /取消/)
})

test('concurrent DEM assets share the total transfer budget', async t => {
  const op = { kind: 'command', command: 'raster.addDem', params: { urls: [0,1,2,3].map(i => `s3://copernicus-dem-90m/${i}.tif`) } }
  const chunk = new Uint8Array(16 * 1024 * 1024)
  const x = await setup(t, async () => 'allowed-once', op, async () => {
    let sent = 0
    return new Response(new ReadableStream({ pull(controller) {
      if (sent++ < 4) controller.enqueue(chunk)
      else controller.close()
    } }))
  })
  await x.control.handle(x.peer, 'approval', x.request)
  const results = await Promise.allSettled([0,1,2,3].map(index => x.control.handle(x.peer, 'dem-asset', { ...x.request, index })))
  assert.ok(results.some(r => r.status === 'rejected' && /预算/.test(r.reason.message)))
  assert.ok(results.filter(r => r.status === 'fulfilled').reduce((sum, r) => sum + r.value.length, 0) <= 192 * 1024 * 1024)
})


test('never policy rejection preserves its real reason in the cancellation poll without enabling it', async t => {
  let policy = 'never'
  const x = await setup(t, async () => 'rejected', undefined, undefined, () => policy)
  await assert.rejects(x.control.handle(x.peer, 'approval', x.request), /never.*当前会话启用审批/)
  const { job, binding } = await x.control.handle(x.peer, 'poll', x.request)
  assert.match(job.reason, /never.*当前会话启用审批/)
  assert.equal(binding.approvalPolicy, 'never')
  assert.equal(policy, 'never')
})
