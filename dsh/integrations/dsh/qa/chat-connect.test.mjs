import test from 'node:test'
import assert from 'node:assert/strict'
import { createControl } from '../plugin/control.js'
import { registerTools } from '../plugin/tools.js'
import { displayWorkspaceTitle } from '../../../frontend/src/components/native-site/workspaceTitle.ts'

const data = { sessionId: 'chat', workspace: '00000001-0000-4000-8000-000000000001', clientId: '00000002-0000-4000-8000-000000000002', expectedRevision: 722 }

test('recent projects use DSH titles, preserve explicit names and distinguish unlabeled history', () => {
  const project = { id: data.workspace, title: 'RustGIS 原生工作区', updated_at: '2026-12-01T12:00:00Z', project_revision: 7 }
  const linked = { ...project, dsh_session_title: '研究区示意图' }
  assert.equal(displayWorkspaceTitle(linked, true), '研究区示意图')
  assert.equal(displayWorkspaceTitle({ ...linked, title: '定稿' }, true), '定稿')
  assert.equal(displayWorkspaceTitle({ ...linked, title: '经纬知图工作区', manually_named: true }, true), '经纬知图工作区')
  assert.notEqual(displayWorkspaceTitle(project, true), displayWorkspaceTitle({ ...project, id: '00000003-0000-4000-8000-000000000003' }, true))
  assert.equal(displayWorkspaceTitle(linked, false), '经纬知图工作区')
})

function setup(t) {
  const peer = { id: 'owner', signal: new AbortController().signal }
  let clock = 0
  const control = createControl({ now: () => clock, sessionExists: id => id === 'chat', backendRequest: async (_peer, path, options) => {
    if (path.endsWith('/binding') || path.endsWith('/heartbeat')) return { id: 'grant', token: 'secret', project_revision: 722, expires_at: clock / 1000 + 60 }
    if (path.endsWith('/executions')) return { execute: true, status: 'running' }
    if (path.endsWith('/commit')) return {status:'succeeded',result:{project_revision:722}}
    assert.fail('unexpected backend action')
  } })
  const tools = new Map()
  registerTools({tools:{register: t => tools.set(t.name, t)}}, control)
  t.after(() => control.dispose())
  const run = (extra = {}, signal = new AbortController().signal) => {
    const tool = tools.get('jwzt_connect')
    assert.ok(tool, '绑定会话 must have a callable chat tool')
    return tool.execute(extra, {agent:{session:{id:'chat'}},callId:'connect-test',signal})
  }
  return { control, peer, run, expire: () => {clock += 61000} }
}

test('chat bind opens its own workbench and verifies the project through a new read-only tool receipt', async t => {
  const f = setup(t)
  await f.control.handle(f.peer, 'bind', data)
  f.expire()
  let requested = 0
  let requestId
  const remove = f.control.watchChat('chat', f.peer, id => { requested++; requestId = id })
  t.after(remove)
  const result = f.run()
  assert.equal(requested, 1)
  await f.control.handle(f.peer, 'bind', data)
  await f.control.handle(f.peer, 'confirm-chat', { ...data, requestId })
  let { job } = await f.control.handle(f.peer, 'poll', data)
  job ||= (await f.control.handle(f.peer, 'poll', data)).job
  assert.equal(job.operation.kind, 'inspect')
  await f.control.handle(f.peer, 'start', {...data, executionId:job.id, expectedRevision:722, changesProject:false})
  await f.control.handle(f.peer, 'commit', {...data, executionId:job.id, result:{}})
  assert.equal((await result).result.project_revision, 722)
})
test('unopened or ambiguous chat windows never cause a guessed project binding', async t => {
  const f = setup(t)
  await assert.rejects(async () => f.run(), /当前对话/)
  const calls = []
  const a = f.control.watchChat('chat', f.peer, () => calls.push('first'))
  const b = f.control.watchChat('chat', {...f.peer,id:'second'}, () => calls.push('second'))
  await assert.rejects(async () => f.run(), /多个窗口/)
  assert.deepEqual(calls, [])
  b()
  const cancel = new AbortController()
  const pending = f.run({}, cancel.signal)
  cancel.abort()
  await assert.rejects(pending, /取消/)
  a()
  assert.throws(() => f.run({sessionId:'another'}), /参数/)
})
