import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import { createControl } from '../plugin/control.js'

async function fixture(autoOnly = false, priorLease = false, authenticated = true) {
  const source = stripTypeScriptTypes(await readFile(new URL('../../../frontend/src/api/harnessConnection.ts', import.meta.url), 'utf8'))
    .replace(/^import .*deployment.*$/m, 'const HARNESS_CLIENT = "00000000-0000-4000-a000-000000000002"')
    .replace('export function connectHarness', 'function connectHarness')
  const listeners = new Map(), timers = new Map(), states = [], actions = []
  let clock = 0, timerId = 0, drop = false, freezes = 0, httpError
  const peer = { id: 'browser-owner', signal: new AbortController().signal }
  const control = createControl({ now: () => clock, sessionExists: () => true, backendRequest: async (_peer, path) => {
    if (!authenticated) throw Object.assign(Error('未登录或会话已过期'), { status: 401 })
    if (priorLease && path.endsWith('/binding') && (priorLease === 'live' || clock < 60000)) throw Object.assign(Error('工程已有有效授权，请先在原会话解除，或等待连接到期'), {status:409})
    if (path.endsWith('/binding') || path.endsWith('/heartbeat')) return { id: 'binding', token: 'private', expires_at: clock / 1000 + 60 }
    if (path.endsWith('/executions')) return { execute: true, status: 'running' }
    if (path.endsWith('/commit')) return { status: 'succeeded', result: { project_revision: 1 } }
    return { status: 'canceled' }
  } })
  const parent = { postMessage() {} }
  const window = { parent, addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type) }
  const context = vm.createContext({ window, location: { origin: 'https://workbench.test' },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, at: clock + ms }); return timerId }, clearTimeout: id => timers.delete(id),
    AbortSignal, AbortController, Date: class extends Date { static now() {return clock} }, console, queueMicrotask,
    fetch: async (path, options) => {
      if (path.endsWith('/status')) return { ok: true, status: 200, json: async () => ({ harness_protocol: 1, harness_ready: true }) }
      const action = path.split('/').at(-1); actions.push(action)
      if (drop && action === 'poll') { drop = false; throw TypeError('temporary connection reset') }
      if (httpError && action === 'poll') { const status = httpError; httpError = undefined; return { ok: false, status, json: async () => { throw SyntaxError('not JSON') } } }
      try { const data = JSON.parse(options.body); if (action === 'poll') data.wait_ms = 0; const result = await control.handle(peer, action, data); return { ok: true, status: 200, json: async () => result } }
      catch (e) { return { ok: false, status: e.status || 500, json: async () => ({ detail: e.message }) } }
    },
  })
  vm.runInContext(source + '\nthis.connectHarness=connectHarness', context)
  const host = { workspace: '00000000-0000-4000-a000-000000000001', flush: async () => {}, harnessRefreshSaved: async () => {}, revision: () => 1,
    harnessFreeze: () => freezes++, harnessBlocked: () => false, harnessCancel() {}, reloadSaved: async () => {} }
  const connection = context.connectHarness(host, state => states.push(state))
  const message = data => listeners.get('message')({ source: parent, origin: 'https://workbench.test', data })
  await message({ jwzt: 'session-context', sessionId: 'test-session' })
  if (!autoOnly) await message({ jwzt: 'workbench-action', action: 'bind' })
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  await settle()
  return { states, actions, control, connection, host, settle, message, login: async () => { authenticated = true; await connection.resumeAuth?.(); await settle() }, dropNext: () => { drop = true }, failNext: status => { httpError = status }, freezes: () => freezes, elapse: ms => { clock += ms },
    async advance(ms) { clock += ms; const due = [...timers].filter(([, t]) => t.at <= clock); for (const [id, t] of due) { timers.delete(id); t.fn() }; await settle() },
  }
}

test('one failed heartbeat recovers without manual rebind or freezing a healthy engine', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.dropNext(); await f.advance(3000); await f.advance(3000); await f.advance(3000)
  assert.equal(f.states.at(-1).phase, 'bound')
  assert.equal(f.actions.filter(x => x === 'bind').length, 1)
  assert.equal(f.freezes(), 0)
})

for (const status of [401, 429]) test(`non-JSON HTTP ${status} preserves authentication vs transient classification`, async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.failNext(status); await f.advance(3000); await f.advance(3000)
  assert.equal(f.states.at(-1).phase, status === 401 ? 'idle' : 'bound')
  assert.equal(f.freezes(), 0)
})

test('failure before native admission settles the queued tool without waiting for timeout', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.host.harnessExecute = async () => { throw Error('snapshot not ready') }
  const pending = f.control.execute({ kind: 'inspect' }, { agent: { session: { id: 'test-session' } }, callId: 'pre-start', signal: new AbortController().signal }).catch(e => e)
  await f.advance(3000); await f.settle()
  assert.ok(f.actions.includes('settled'), 'pre-start failure must settle the broker job')
  assert.match((await pending).message, /snapshot not ready/)
})

test('background-delayed poll renews an unexpired backend lease from the same browser', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  await f.advance(46000)
  assert.equal(f.states.at(-1).phase, 'bound')
  assert.equal(f.freezes(), 0)
})

test('a model tool arriving during recovery waits for the same browser heartbeat', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.host.harnessExecute = async (job, control) => {
    await control('start', { executionId: job.id, expectedRevision: 1, changesProject: false })
    await control('commit', { executionId: job.id, text: '{}', result: {} })
  }
  f.elapse(61000)
  const pending = f.control.execute({ kind: 'inspect' }, { agent: { session: { id: 'test-session' } }, callId: 'after-sleep', signal: new AbortController().signal }).catch(e => e)
  await f.advance(0); await f.advance(3000)
  assert.equal((await pending).status, 'succeeded')
})


test('next model tool waits for browser commit cleanup before entering the engine', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  const calls = []; let finish
  const cleanup = new Promise(resolve => { finish = resolve })
  f.host.harnessExecute = async (job, control) => {
    calls.push(job.id)
    await control('start', { executionId: job.id, expectedRevision: 1, changesProject: false })
    await control('commit', { executionId: job.id, text: '{}', result: {} })
    if (calls.length === 1) await cleanup
  }
  const exec = callId => f.control.execute({ kind: 'inspect' }, {
    agent: { session: { id: 'test-session' } }, callId, signal: new AbortController().signal,
  }).catch(e => e)
  const first = exec('first'); await f.advance(3000); await first
  const next = exec('next'); await f.advance(3000)
  assert.equal(calls.length, 1, 'second command must not enter while first is still applying its receipt')
  finish(); await f.settle(); await f.advance(3000); await next
  assert.equal(calls.length, 2)
})

test('closing a long poll aborts its wait and cannot keep a plugin shutdown alive', async () => {
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002' }
  const control = createControl({ sessionExists: () => true, backendRequest: async () => ({ id: 'lease', token: 'private', expires_at: Date.now() / 1000 + 60 }) })
  await control.handle(peer, 'bind', { ...data, expectedRevision: 1 })
  const abort = new AbortController()
  const disconnected = control.handle(peer, 'poll', { ...data, wait_ms: 15000 }, abort.signal)
  await Promise.resolve(); abort.abort()
  await assert.rejects(disconnected, /轮询已关闭/)
  const pending = control.handle(peer, 'poll', { ...data, wait_ms: 15000 })
  await Promise.resolve(); control.dispose()
  await assert.rejects(pending, /连接已更换|连接已失效/)
})

test('shutdown during upstream heartbeat does not install a new long-poll waiter', async () => {
  let reply
  const heartbeat = new Promise(resolve => { reply = resolve })
  const grant = { id: 'lease', token: 'private', expires_at: Date.now() / 1000 + 60 }
  const control = createControl({ sessionExists: () => true, backendRequest: async (_peer, path) => path.endsWith('/heartbeat') ? heartbeat : grant })
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002' }
  await control.handle(peer, 'bind', { ...data, expectedRevision: 1 })
  const pending = control.handle(peer, 'poll', { ...data, wait_ms: 15000 })
  control.dispose(); reply(grant)
  await assert.rejects(pending, /连接已更换/)
})

test('poll cannot renew an expired backend lease or a different browser identity', async t => {
  let expired = false, renewals = 0
  const control = createControl({ sessionExists: () => true, backendRequest: async (_peer, path) => {
    if (path.endsWith('/heartbeat')) {
      renewals++
      if (expired) throw Object.assign(Error('backend lease expired'), { status: 409 })
    }
    return { id: 'lease', token: 'private', expires_at: Date.now() / 1000 + 60 }
  } })
  t.after(() => control.dispose())
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002' }
  await control.handle(peer, 'bind', { ...data, expectedRevision: 1 })
  await assert.rejects(control.handle({ ...peer, id: 'other' }, 'poll', data), /不属于当前窗口/)
  await assert.rejects(control.handle(peer, 'poll', { ...data, clientId: '00000000-0000-4000-a000-000000000003' }), /不属于当前窗口/)
  assert.equal(renewals, 0)
  expired = true
  await assert.rejects(control.handle(peer, 'poll', data), /backend lease expired/)
})

test('a queued tool cancellation never cancels the previous browser cleanup or executes the queued tool', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  let finish; const cleanup = new Promise(resolve => { finish = resolve })
  let entries = 0, canceled = 0
  f.host.harnessCancel = () => canceled++
  f.host.harnessExecute = async (job, control) => {
    entries++
    await control('start', { executionId: job.id, expectedRevision: 1, changesProject: false })
    await control('commit', { executionId: job.id, text: '{}', result: {} })
    await cleanup
  }
  const exec = (callId, signal) => f.control.execute({ kind: 'inspect' }, { agent: { session: { id: 'test-session' } }, callId, signal }).catch(e => e)
  const first = exec('first', new AbortController().signal); await f.advance(3000); await first
  const abort = new AbortController(), next = exec('next', abort.signal); await f.advance(3000)
  abort.abort(); await f.advance(3000); finish(); await f.settle(); await next
  assert.equal(entries, 1)
  assert.equal(canceled, 0)
})

test('a queued but never-started job does not prevent revision-checked idle recovery', async t => {
  let clock = 0, resume
  const control = createControl({ now: () => clock, sessionExists: () => true, backendRequest: async (_peer, path, options) => {
    if (path.endsWith('/heartbeat')) {
      resume = options.body.resume_revision
      assert.equal(resume, 0, 'queued job has no durable execution and may request guarded recovery')
    }
    return { id: 'lease', token: 'private', project_revision: 0, expires_at: clock / 1000 + 60 }
  } })
  t.after(() => control.dispose())
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002' }
  await control.handle(peer, 'bind', { ...data, expectedRevision: 0 })
  const pending = control.execute({ kind: 'inspect' }, { agent: { session: { id: 'session' } }, callId: 'queued', signal: new AbortController().signal }).catch(e => e)
  clock = 61000
  const result = await control.handle(peer, 'poll', data)
  assert.ok(result.job.id)
  await control.handle(peer, 'failed', { ...data, executionId: result.job.id })
  await control.handle(peer, 'settled', { ...data, executionId: result.job.id, error: 'test cleanup' })
  await pending
})


test('opening a ready workbench connects to its DSH session without a bind click', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  assert.equal(f.states.at(-1)?.phase, 'bound')
  assert.equal(f.actions.filter(x => x === 'bind').length, 1)
})

test('duplicate bind for the same live owner and document returns the existing lease', async t => {
  let grants = 0
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002', expectedRevision: 1 }
  const c = createControl({ sessionExists: () => true, backendRequest: async () => {
    grants++; return { id: 'lease', token: 'private', project_revision: 1, expires_at: Date.now() / 1000 + 60 }
  } })
  t.after(() => c.dispose())
  const first = await c.handle(peer, 'bind', data)
  assert.deepEqual(await c.handle(peer, 'bind', data), first)
  assert.equal(grants, 1)
})


test('manual disconnect stays disconnected until explicit reconnect; session switch releases the old lease', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  await f.message({ jwzt: 'workbench-action', action: 'release' })
  await f.message({ jwzt: 'session-context', sessionId: 'test-session' })
  await f.advance(10000)
  assert.equal(f.states.at(-1).phase, 'idle')
  assert.equal(f.actions.filter(a => a === 'bind').length, 1)
  await f.message({ jwzt: 'session-context', sessionId: 'second-session' })
  assert.equal(f.states.at(-1).phase, 'bound')
  await f.message({ jwzt: 'session-context', sessionId: 'third-session' })
  assert.equal(f.actions.filter(a => a === 'release').length, 2)
  assert.equal(f.actions.filter(a => a === 'bind').length, 3)
})

test('an already reconciled cancellation does not start a second rollback or freeze the project', async t => {
  const f = await fixture(); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.host.harnessExecute = async (job, control) => {
    await control('failed', { executionId: job.id, error: 'network rejected' })
    await control('settled', { executionId: job.id, error: 'network rejected' })
    throw Object.assign(Error('network rejected'), { harnessSettled: true })
  }
  const pending = f.control.execute({ kind: 'inspect' }, { agent: { session: { id: 'test-session' } }, callId: 'reconciled', signal: new AbortController().signal }).catch(e => e)
  await f.advance(3000); await pending; await f.settle()
  assert.equal(f.actions.filter(a => a === 'failed').length, 1)
  assert.equal(f.actions.filter(a => a === 'settled').length, 1)
  assert.equal(f.states.at(-1).phase, 'bound')
  assert.equal(f.freezes(), 0)
})

test('a refreshed document resumes a silent idle lease, while live windows and other owners are fenced', async t => {
  let clock = 0
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = { sessionId: 'session', workspace: '00000000-0000-4000-a000-000000000001', clientId: '00000000-0000-4000-a000-000000000002', expectedRevision: 1 }
  const c = createControl({ now: () => clock, sessionExists: () => true, backendRequest: async () => ({ id: 'lease', token: 'private', project_revision: 1, expires_at: clock / 1000 + 60 }) })
  t.after(() => c.dispose())
  const first = await c.handle(peer, 'bind', data)
  const next = { ...data, clientId: '00000000-0000-4000-a000-000000000003' }
  await assert.rejects(c.handle(peer, 'bind', next), /等待原窗口/)
  clock = 26000
  await assert.rejects(c.handle({ ...peer, id: 'different-owner' }, 'bind', next), /另一工程/)
  await assert.rejects(c.handle(peer, 'bind', { ...next, expectedRevision: 2 }), /等待原窗口/)
  assert.equal((await c.handle(peer, 'bind', next)).bindingId, first.bindingId)
  await assert.rejects(c.handle(peer, 'poll', data), /不属于当前窗口/)
})

test('a restarted host waits out the previous backend lease and connects without a click', async t => {
  const f=await fixture(true,true);t.after(()=>{f.connection.dispose();f.control.dispose()})
  assert.equal(f.states.at(-1).phase,'reconnecting')
  await f.advance(60001);await f.settle()
  assert.equal(f.states.at(-1).phase,'bound')
  assert.equal(f.actions.filter(x=>x==='bind').length,2)
})

test('an occupied backend lease does not flash connecting on every retry', async t => {
  const f=await fixture(true,'live');t.after(()=>{f.connection.dispose();f.control.dispose()})
  for(let i=0;i<10;i++) {await f.advance(3000);await f.message({jwzt:'session-context',sessionId:'test-session'})}
  assert.equal(f.states.filter(s=>s.phase==='binding').length,1)
  assert.ok(f.actions.filter(x=>x==='bind').length<=11,'duplicate context must not bypass retry pacing')
})

test('occupied lease stops automatic attempts and a release notification resumes them', async t => {
  const f=await fixture(true,'live');t.after(()=>{f.connection.dispose();f.control.dispose()})
  await f.advance(66000);const attempts=f.actions.filter(x=>x==='bind').length
  assert.equal(f.states.at(-1).phase,'idle')
  await f.advance(60000);await f.message({jwzt:'session-context',sessionId:'test-session',active:true})
  assert.equal(f.actions.filter(x=>x==='bind').length,attempts)
  await f.message({jwzt:'session-context',sessionId:'test-session',active:true,resume:true})
  assert.equal(f.actions.filter(x=>x==='bind').length,attempts+1)
})
test('an off-screen retained conversation releases and can reconnect without a bind click', async t => {
  const f=await fixture(true);t.after(()=>{f.connection.dispose();f.control.dispose()})
  await f.message({jwzt:'session-context',sessionId:'test-session',active:false})
  assert.equal(f.actions.filter(x=>x==='release').length,1)
  await f.message({jwzt:'session-context',sessionId:'test-session',active:true})
  assert.equal(f.states.at(-1).phase,'bound')
  assert.equal(f.actions.filter(x=>x==='bind').length,2)
})


test('handoff waits for a running tool and browser cleanup without cancellation', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  let finish, canceled = 0
  const cleanup = new Promise(resolve => { finish = resolve })
  f.host.harnessCancel = () => canceled++
  f.host.harnessExecute = async (job, control) => {
    await control('start', { executionId: job.id, expectedRevision: 1, changesProject: false })
    await cleanup
    await control('commit', { executionId: job.id, text: '{}', result: {} })
  }
  const pending = f.control.execute({ kind: 'inspect' }, { agent: { session: { id: 'test-session' } }, callId: 'handoff', signal: new AbortController().signal })
  await f.advance(3000)
  await f.message({ jwzt: 'session-context', sessionId: 'test-session', active: false })
  assert.equal(f.actions.includes('release'), false)
  finish(); await pending; await f.settle()
  assert.equal(f.actions.filter(x => x === 'release').length, 1)
  assert.equal(canceled, 0)
  assert.equal(f.freezes(), 0)
})

test('manual disconnect survives window activation and another tab release notification', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  await f.message({ jwzt: 'workbench-action', action: 'release' })
  await f.message({ jwzt: 'session-context', sessionId: 'test-session', active: false })
  await f.message({ jwzt: 'session-context', sessionId: 'test-session', active: true, resume: true })
  assert.equal(f.actions.filter(x => x === 'bind').length, 1)
})


test('unrelated release notification does not stop a connected conversation heartbeat', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  const polls = f.actions.filter(x => x === 'poll').length
  await f.message({ jwzt: 'session-context', sessionId: 'test-session', active: true, resume: true })
  await f.advance(3000)
  assert.ok(f.actions.filter(x => x === 'poll').length > polls)
})


test('successful reauthentication resumes a failed automatic connection without a bind click', async t => {
  const f = await fixture(true, false, false); t.after(() => { f.connection.dispose(); f.control.dispose() })
  assert.equal(f.states.at(-1).phase, 'idle')
  assert.match(f.states.at(-1).message, /未登录/)
  await f.login()
  assert.equal(f.states.at(-1).phase, 'bound')
  assert.equal(f.actions.filter(x => x === 'bind').length, 2)
})

test('reauthentication respects manual disconnect and inactive or disposed workbenches', async t => {
  for (const mode of ['manual', 'inactive', 'disposed']) {
    const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
    if (mode === 'manual') await f.message({ jwzt: 'workbench-action', action: 'release' })
    if (mode === 'inactive') await f.message({ jwzt: 'session-context', sessionId: 'test-session', active: false })
    if (mode === 'disposed') f.connection.dispose()
    const before = f.actions.filter(x => x === 'bind').length
    await f.login()
    assert.equal(f.actions.filter(x => x === 'bind').length, before, mode)
  }
})


test('reauthentication does not bypass unresolved execution recovery', async t => {
  const f = await fixture(true, false, false); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.host.harnessBlocked = () => true
  await f.login()
  assert.equal(f.states.at(-1).phase, 'lost')
  assert.equal(f.actions.filter(x => x === 'bind').length, 1)
})

test('an idle stale grant can be bound again without freezing an engine with no pending operation', async t => {
  const f = await fixture(true); t.after(() => { f.connection.dispose(); f.control.dispose() })
  f.failNext(409); await f.advance(3000)
  assert.equal(f.freezes(), 0)
  await f.message({ jwzt: 'workbench-action', action: 'bind' })
  assert.equal(f.states.at(-1).phase, 'bound')
})
