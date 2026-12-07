import test from 'node:test'
import assert from 'node:assert/strict'
import { createControl } from '../plugin/control.js'
const op = { kind: 'command', command: 'layer.addData', params: { path: '/approved/area.shp', name: 'Area' } }
const descriptor = { kind: 'shapefile', path: '/approved/area.shp', max_bytes: 20971520, files: ['shp','shx','dbf','prj','cpg'].map(ext => ({ path: '/approved/area.' + ext, name: 'area.' + ext, required: ['shp','shx','dbf'].includes(ext) })) }
async function setup(t, answer = 'allowed-once') {
 const peer={id:'owner',signal:new AbortController().signal},abort=new AbortController()
 const data={sessionId:'file-session',workspace:'00000000-0000-4000-a000-000000000001',clientId:'00000000-0000-4000-a000-000000000002'}
 let reads=0,asked=0
 const control=createControl({sessionExists:()=>true,backendRequest:async(_,path)=>path.endsWith('/binding')||path.endsWith('/heartbeat')?{id:'binding',token:'test',expires_at:Date.now()/1000+100}:path.endsWith('/executions')?{status:'running',execute:true}:{status:'canceled'},
  requestApproval:async()=>{asked++;return answer}, readImport:async()=>{reads++;return {files:[],manifest:[]}}})
 t.after(()=>control.dispose());await control.handle(peer,'bind',{...data,expectedRevision:1})
 const promise=control.execute(op,{agent:{session:{id:data.sessionId}},signal:abort.signal,callId:'file-call'}).catch(e=>e)
 const {job}=await control.handle(peer,'poll',data)
 const req={...data,executionId:job.id,review:{request_id:job.id+':1',files:true,network:false,why:'reads explicitly selected Shapefile',details:{transfer:descriptor}}}
 await control.handle(peer,'start',{...req,expectedRevision:1})
 return {control,peer,req,abort,promise,counts:()=>({reads,asked})}
}
test('exact Shapefile asks once before any file read, then consumes one transfer',async t=>{
 const x=await setup(t)
 await assert.rejects(x.control.handle(x.peer,'file-import',x.req),/单次批准/)
 assert.deepEqual(x.counts(),{reads:0,asked:0})
 const grant=await x.control.handle(x.peer,'approval',x.req)
 assert.equal(grant.allowed,true);assert.deepEqual(x.counts(),{reads:0,asked:1})
 await x.control.handle(x.peer,'file-import',x.req)
 assert.equal(x.counts().reads,1)
 await assert.rejects(x.control.handle(x.peer,'file-import',x.req),/已经取用/)
})
for(const outcome of ['rejected','cancelled','unavailable']) test(`${outcome}: no file read and precise error`,async t=>{
 const x=await setup(t,outcome)
 await assert.rejects(x.control.handle(x.peer,'approval',x.req),/文件未读取/)
 assert.equal(x.counts().reads,0)
 await assert.rejects(x.control.handle(x.peer,'file-import',x.req),/单次批准/)
})
test('review cannot substitute a path or add a filesystem permission to a network request',async t=>{
 const x=await setup(t)
 const review=structuredClone(x.req.review);review.details.transfer.files[0].path='/other/area.shp'
 await assert.rejects(x.control.handle(x.peer,'approval',{...x.req,review}),/不匹配/)
 assert.deepEqual(x.counts(),{reads:0,asked:0})
})

test('the live session can re-enable prompts and a disabled session does not create an import baseline', async t => {
  const peer = { id: 'owner', signal: new AbortController().signal }
  const data = {
    sessionId: 'file-session', workspace: '00000000-0000-4000-a000-000000000001',
    clientId: '00000000-0000-4000-a000-000000000002',
  }
  const describe = { kind: 'describe', capabilityKind: 'command', id: op.command }
  let policy = 'never', starts = 0, asks = 0, reads = 0
  const control = createControl({
    sessionExists: () => true,
    approvalPolicy: () => policy,
    enableApproval: async id => { assert.equal(id, data.sessionId); policy = 'ask' },
    backendRequest: async (_, path, request) => {
      if (path.endsWith('/binding') || path.endsWith('/heartbeat')) {
        return { id: 'binding', token: 'test', expires_at: Date.now() / 1000 + 100 }
      }
      if (path.endsWith('/executions')) {
        starts += Number(request.body.operation.kind === 'command')
        return { status: 'running', execute: true }
      }
      if (path.endsWith('/commit')) {
        return { status: 'succeeded', result: { observed: request.body.result } }
      }
      return { status: 'canceled' }
    },
    requestApproval: async () => { asks++; return 'allowed-once' },
    readImport: async () => { reads++; return { files: [], manifest: [] } },
  })
  t.after(() => control.dispose())
  await control.handle(peer, 'bind', { ...data, expectedRevision: 1 })
  const call = (operation, callId) => control.execute(operation, {
    agent: { session: { id: data.sessionId } }, signal: peer.signal, callId,
  })
  const readDescription = async callId => {
    const result = call(describe, callId)
    const { job } = await control.handle(peer, 'poll', data)
    const request = { ...data, executionId: job.id }
    await control.handle(peer, 'start', { ...request, expectedRevision: 1 })
    await control.handle(peer, 'commit', { ...request, result: {
      operation: 'describe', value: {
        assessment: { permission: { status: 'approval_required' } },
        readiness: { status: 'ready_for_execution_checks' },
      },
    } })
    return (await result).result.observed.value
  }
  const blocked = await readDescription('describe-never')
  assert.equal(blocked.assessment.permission.status, 'blocked')
  assert.match(blocked.assessment.permission.blocked_reason, /当前会话启用审批/)
  assert.equal(blocked.readiness.status, 'blocked')
  await assert.rejects(call(op, 'blocked-file'), /文件未读取.*当前会话启用审批/)
  assert.equal((await control.handle(peer, 'poll', data)).job, null)
  assert.deepEqual([starts, asks, reads], [0, 0, 0])

  const binding = await control.handle(peer, 'enable-approval', data)
  assert.equal(binding.approvalPolicy, 'ask')
  assert.equal((await readDescription('describe-ask')).assessment.permission.status, 'approval_required')
  const recovered = call(op, 'fresh-file').catch(error => error)
  const { job } = await control.handle(peer, 'poll', data)
  const request = { ...data, executionId: job.id }
  await control.handle(peer, 'start', { ...request, expectedRevision: 1 })
  assert.deepEqual([starts, asks, reads], [1, 0, 0])
  const review = { request_id: job.id + ':1', files: true, network: false, why: 'Shapefile', details: { transfer: descriptor } }
  await control.handle(peer, 'approval', { ...request, review })
  await control.handle(peer, 'file-import', request)
  assert.deepEqual([starts, asks, reads], [1, 1, 1])
  await control.handle(peer, 'commit', { ...request, result: { operation: 'command' } })
  assert.equal((await recovered).status, 'succeeded')
})
