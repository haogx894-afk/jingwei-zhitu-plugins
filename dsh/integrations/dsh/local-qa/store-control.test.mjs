import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore, projectKey, digest } from '../local-plugin/store.js'
import { createControl } from '../local-plugin/control.js'
const snapshot = value => JSON.stringify({ maps: [{ name: 'Map', layers: [{ name: 'source', value }] }] })
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'jwzt-local-')); t.after(() => rm(root, { recursive: true, force: true }))
  const store = createStore(root), key = projectKey('s1')
  await store.save(key, 0, snapshot(1))
  return { store, key }
}
test('atomic revisions, automatic baseline and diff preserve source', async t => {
  const { store, key } = await setup(t), op = { kind: 'command', command: 'layer.rename' }
  const before = await store.begin(key, 1, 'call', op, true)
  assert.equal(before.baseline.revision, 1)
  await assert.rejects(store.save(key, 1, snapshot(9)), /工具正在执行/)
  const receipt = await store.commit(key, 1, 'call', op, snapshot(2), {}, () => {})
  assert.equal(receipt.result.project_revision, 2)
  assert.equal((await store.diff(key, before.baseline.id)).changes[0].before.value, 1)
  assert.deepEqual(await store.commit(key, 1, 'call', op, snapshot(99), {}, () => {}), receipt)
  await assert.rejects(store.save(key, 1, snapshot(8)), /版本已变化/)
})
test('cancel before commit cannot replace saved project', async t => {
  const { store, key } = await setup(t), op = { kind: 'command' }
  await store.begin(key, 1, 'call', op, true)
  await assert.rejects(store.commit(key, 1, 'call', op, snapshot(9), {}, () => { throw Error('canceled') }), /canceled/)
  await store.fail(key, 'call', 'canceled')
  assert.equal((await store.load(key)).text, snapshot(1))
})
test('restart recovers pending receipt but never replays it', async t => {
  const { store, key } = await setup(t)
  await store.begin(key, 1, 'call', {}, true)
  const restarted = createStore(store.root); await restarted.recover(key)
  assert.equal((await restarted.receipt(key, 'call')).status, 'failed')
  assert.equal((await restarted.load(key)).text, snapshot(1))
})
test('read-only transaction has no baseline or revision increase', async t => {
  const { store, key } = await setup(t), op = { kind: 'inspect' }
  await store.begin(key, 1, 'call', op, false)
  const r = await store.commit(key, 1, 'call', op, snapshot(1), {}, () => {})
  assert.equal(r.result.baseline, null); assert.equal(r.result.project_revision, 1)
})
test('invalid snapshot, file signature and path traversal rejected', async t => {
  const { store, key } = await setup(t)
  await assert.rejects(store.save(key, 1, '{"invalid":true}'))
  await assert.rejects(store.export(key, 'png', Buffer.from('fake').toString('base64')))
  await assert.rejects(store.readExport(key, '../../secret'))
  await assert.rejects(store.load('../../secret'))
})
async function broker(t, opts = {}) {
  const env = await setup(t), peer = { id: 'peer', signal: new AbortController().signal }, clientId = 'a0000000-0000-0000-0000-000000000001'
  const control = createControl({ store: env.store, sessionExists: s => s === 's1', approval: async () => 'allowed-once', ...opts }); t.after(() => control.dispose())
  const data = { sessionId: 's1', clientId }
  await control.handle(peer, 'bind', data)
  const exec = { agent: { session: { id: 's1' } }, callId: 'call1', signal: new AbortController().signal }
  return { ...env, control, peer, data, exec, call: (a, d = {}) => control.handle(peer, a, { ...data, ...d }) }
}
test('exclusive binding rejects a second active window', async t => {
  const b = await broker(t)
  await assert.rejects(b.control.handle(b.peer, 'bind', { ...b.data, clientId: 'b0000000-0000-0000-0000-000000000002' }), /已有工作台/)
})
test('tool round trip and durable dedup after broker restart', async t => {
  const b = await broker(t), op = { kind: 'command', command: 'layer.rename' }, result = b.control.execute(op, b.exec)
  const job = await waitJob(b)
  assert.ok(job)
  await b.call('start', { executionId: job.id, revision: 1, modifying: true })
  await b.call('commit', { executionId: job.id, text: snapshot(2), observed: { ok: true } })
  const r = await result
  b.control.dispose()
  const other = createControl({ store: b.store, sessionExists: () => true, approval: async () => { throw Error('unexpected') } }); t.after(() => other.dispose())
  await other.handle(b.peer, 'bind', b.data)
  assert.deepEqual(await other.execute(op, b.exec), r)
  await assert.rejects(other.execute({ ...op, params: { changed: true } }, b.exec), /已有未成功记录/)
})
test('network rejection, exact review binding and cancellation', async t => {
  const b = await broker(t, { approval: async () => 'rejected' }), abort = new AbortController()
  const result = b.control.execute({ kind: 'command', command: 'stac.search' }, { ...b.exec, signal: abort.signal }); result.catch(() => {})
  const id = (await waitJob(b)).id
  await b.call('start', { executionId: id, revision: 1, modifying: false })
  const review = { request_id: 'grant-1', network: true, what: 'search', why: 'network', details: { host: 'example.org' } }
  await assert.rejects(b.call('approval', { executionId: id, review }), /未取得/)
  await assert.rejects(b.call('approval', { executionId: id, review: { ...review, request_id: 'grant-2' } }), /不能替换/)
  abort.abort()
  await assert.rejects(b.call('commit', { executionId: id, text: snapshot(9) }), /取消/)
  await b.call('fail', { executionId: id, error: 'canceled' })
  await assert.rejects(result, /canceled/)
  assert.equal((await b.store.load(b.key)).revision, 1)
})
test('unsupported DEM rejected before queuing or saving', async t => {
  const b = await broker(t)
  await assert.rejects(b.control.execute({ kind: 'command', command: 'raster.addDem' }, b.exec), /未包含/)
  assert.equal((await b.call('poll')).job, null)
})

async function waitJob(b) { for (let i = 0; i < 100; i++) { const j = (await b.call('poll')).job; if (j) return j; await new Promise(r => setTimeout(r, 5)) } throw Error('job not queued') }
test('same owner resumes polling after an idle lease without rebinding', async t => {
  let clock = 0
  const b = await broker(t, { now: () => clock })
  clock = 60000
  await assert.rejects(b.control.execute({ kind: 'inspect' }, b.exec), /请在当前/)
  assert.equal((await b.call('poll')).job, null)
  await assert.rejects(b.control.execute({ kind: 'command', command: 'raster.addDem' }, b.exec), /未包含/)
})
