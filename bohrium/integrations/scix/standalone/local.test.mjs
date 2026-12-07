// Run with node --test. These use the same local controller and disk store as the package.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createStore, projectKey, digest, compare } from './store.js'
import { createControl } from './control.js'
import { setImmediate as tick } from 'node:timers/promises'

async function fixture(t, overrides={}) {
  const dir=await mkdtemp(join(tmpdir(),'scix-independent-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const store=createStore(dir), key=projectKey('scope'), session=randomUUID(), clientId=randomUUID()
  const c=createControl({store,keyFor:()=>key,sessionExists:()=>true,timeout:1000,...overrides})
  t.after(()=>c.dispose())
  const peer={id:'win-A',signal:new AbortController().signal}, data={sessionId:session,clientId}
  return {store,key,c,session,peer,data}
}
test('only one of two simultaneous bind requests acquires a session',async t=>{
  const {c,data,peer}=await fixture(t)
  const outcomes=await Promise.allSettled([c.handle(peer,'bind',data),c.handle({...peer,id:'win-B'},'bind',{...data,clientId:randomUUID()})])
  assert.deepEqual(outcomes.map(r=>r.status),['fulfilled','rejected'])
})
test('export ID is persisted before progress, and an interrupted queue is never replayed',async t=>{
  const {store,key,c,session,data,peer}=await fixture(t)
  await store.seed(key,50,JSON.stringify({name:'Map',maps:[]}))
  await c.handle(peer,'bind',data)
  const exec={agent:{session:{id:session}},callId:randomUUID(),signal:new AbortController().signal}
  let id
  const running=c.execute({kind:'export',target:'map',format:'png'},exec,x=>{id=x}).catch(e=>e)
  while (!id) await tick()
  assert.equal(id,digest(JSON.stringify([session,exec.callId])))
  assert.equal((await c.exportStatus(session,id)).status,'queued')
  c.dispose();await running;await store.recover(key)
  const reboot=createControl({store,keyFor:s=>s===session?key:projectKey('another'),sessionExists:()=>true})
  assert.equal((await reboot.exportStatus(session,id)).status,'failed')
  await assert.rejects(reboot.exportStatus('another',id),/没有此导出记录/)
  assert.equal((await store.load(key)).revision,50)
  reboot.dispose()
})

test('diff reports layer metadata even when preceding geometry exceeds the preview budget', () => {
  const snapshot = name => JSON.stringify({maps:[{layers:[{geometry:Array(60000).fill(4)}, {id:2,name}]}]})
  const diff = compare(snapshot('村界'),snapshot('新村界'))
  assert.equal(diff.change, 'changed')
  assert.deepEqual(diff.changes.map(item=>item.path), ['/maps/0/layers/1/name'])
  assert.ok(diff.omitted > 0)
})

test('closing a running panel settles its call before a new panel binds', async t => {
  const {store,key,c,session,data,peer}=await fixture(t)
  await store.seed(key,1,'{"maps":[]}')
  await c.handle(peer,'bind',data)
  const exec={agent:{session:{id:session}},callId:randomUUID(),signal:new AbortController().signal}
  const running=c.execute({kind:'inspect'},exec)
  const failed=assert.rejects(running,/关闭/)
  let job
  while (!job) { await tick(); ({job}=await c.handle(peer,'poll',data)) }
  await c.handle(peer,'start',{...data,executionId:job.id,revision:1,modifying:false})
  assert.deepEqual(await c.handle(peer,'release',data),{released:true})
  await failed
  const rebound=await c.handle({...peer,id:'window2'},'bind',{...data,clientId:randomUUID()})
  assert.equal(rebound.project.revision,1)
  assert.equal((await store.receipt(key,job.id)).status,'failed')
})

test('an expired panel cannot submit a late result after another window takes over', async t => {
  let now=0
  const {store,key,c,session,data,peer}=await fixture(t,{now:()=>now})
  await store.seed(key,1,'{"maps":[]}')
  await c.handle(peer,'bind',data)
  const running=c.execute({kind:'inspect'},{agent:{session:{id:session}},callId:randomUUID(),signal:new AbortController().signal})
  const failed=assert.rejects(running,/过期/)
  let job
  while (!job) { await tick(); ({job}=await c.handle(peer,'poll',data)) }
  const args={...data,executionId:job.id,revision:1,modifying:false}
  await c.handle(peer,'start',args)
  now=21000
  await c.handle({...peer,id:'another'},'bind',{...data,clientId:randomUUID()})
  await failed
  await assert.rejects(c.handle(peer,'observe',args),/连接已变化/)
  assert.equal((await store.receipt(key,job.id)).status,'failed')
})

test('observation pins the saved revision, and a lost response can be retrieved again', async t => {
  const {store,key,c,session,data,peer}=await fixture(t)
  const text='{"maps":[]}'
  await store.seed(key,1,text)
  await c.handle(peer,'bind',data)
  const running=c.execute({kind:'inspect'},{agent:{session:{id:session}},callId:randomUUID(),signal:new AbortController().signal})
  let job
  while (!job) { await tick(); ({job}=await c.handle(peer,'poll',data)) }
  const args={...data,executionId:job.id,revision:1,modifying:false}
  await c.handle(peer,'start',args)
  await c.handle(peer,'observe',{...args,observed:{operation:'inspect'}})
  const receipt=await running
  assert.deepEqual(await c.handle(peer,'observe',args),receipt)
  assert.equal(receipt.result.sha256,digest(text))
  assert.equal((await store.versions(key)).length,0)
})

test('nested geometry cannot consume the metadata comparison budget', () => {
  const geometry=Array(45).fill(Array(45).fill(Array(45).fill(4)))
  const project=(name,visible,transparency)=>JSON.stringify({maps:[{layers:[{geometry},{name,visible,transparency}]}]})
  const result=compare(project('村界',true,12),project('新村界',false,34))
  assert.deepEqual(result.changes.map(c=>c.path),['/maps/0/layers/1/name','/maps/0/layers/1/visible','/maps/0/layers/1/transparency'])
})

test('recovery journal reconstructs disjoint edits and reuses unchanged raster content', async () => {
  const {editPieces}=await import('./recovery-draft.js')
  const raster='abCd1234'.repeat(128*1024)
  const original=JSON.stringify({name:'地图',raster,visible:true})
  const edited=JSON.stringify({name:'新地图',raster,visible:false})
  const pieces=editPieces(original,edited)
  const restored=pieces.map(part=>typeof part==='string' ? part : original.slice(part[0],part[0]+part[1])).join('')
  assert.equal(restored,edited)
})
