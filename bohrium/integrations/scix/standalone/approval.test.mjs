import test from 'node:test'
import assert from 'node:assert/strict'
import {networkPolicy, requestNetwork, describeNetwork} from './network-approval.js'
import {currentPreferences,currentSettings,skillView} from './skill-library.js'

test('capability inspection reports the session policy without opening approval',()=>{
  const host={effectivePolicy:()=> 'never',request:()=>assert.fail('inspection asked for permission')}
  const result={detail:{permission:{network:true}},assessment:{permission:{status:'approval_required',declaration:{network:true}}},readiness:{status:'approval_required'}}
  describeNetwork(result,networkPolicy(host,{}))
  assert.equal(result.readiness.status,'blocked')
  assert.match(result.detail.permission.approval,/逐次审批/)
  assert.match(result.assessment.permission.reason,/玻尔科学空间/)
  assert.equal(networkPolicy(null,{}).mode,'unavailable')
})
test('only a live allowed-once decision releases the network request',async()=>{
  const request={agent:{session:{}},signal:new AbortController().signal,reason:'stac.search'}
  for (const [policy,outcome,message] of [['never','rejected',/关闭了逐次审批/],['ask','rejected',/拒绝了本次/],
    ['ask','unavailable',/没有可用的审批/],['ask','cancelled',/已取消/],['ask','unknown',/没有可用的审批/]]) {
    await assert.rejects(requestNetwork({effectivePolicy:()=>policy,request:async()=>outcome},request),message)
  }
  const allow={request:async()=> 'allowed-once'}
  assert.equal(await requestNetwork(allow,request),'allowed-once')
  await assert.rejects(requestNetwork(allow,{...request,signal:AbortSignal.abort(new DOMException('','TimeoutError'))}),/超时/)
})
test('old pins and recent skills resolve to the same version under the new catalog name',()=>{
  const old='builtin:dsh-smart-charts', id='builtin:map-grouped-statistics', pin={id:old,version:1}
  assert.deepEqual(currentSettings({skill:pin}).skill,{id,version:1})
  assert.deepEqual(currentPreferences({recent_skills:[old]}).recent_skills,[id])
  assert.equal(skillView([{id,version:1}],{},old,1).id,id)
})

test('an unsupported runtime has no approval instructions even for network commands',()=>{
  const result={assessment:{runtimeReason:'此通道不可用',permission:{status:'approval_required',declaration:{network:true}}},
    detail:{permission:{network:true}},readiness:{runtime:'blocked',permission:'approval_required',status:'blocked'}}
  describeNetwork(result,{mode:'ask',hint:'允许这一次'})
  assert.equal(result.readiness.permission,'blocked')
  assert.equal(result.assessment.permission.reason,'此通道不可用')
  assert.equal(result.detail.permission.approval,'此通道不可用')
  assert.equal(result.host_approval,undefined)
})
