import assert from 'node:assert/strict'
import test from 'node:test'
import { recoveredToolErrors } from '../src/components/native-assistant/toolRecovery.ts'

const command = (index: number, error: boolean, overrides: Record<string, unknown> = {}) => ({ index, entry: {
  type: 'tool', name: 'run_command', error,
  summary: 'edit.calculateGeometry ' + JSON.stringify({layer: 7, field:'area_km2', property:'area', scope:'all', create:true, unit:error ? 'km' : 'km2', ...overrides}),
  result: error ? 'unit does not match the property' : JSON.stringify({field:'area_km2',rows:3731,nulls:0}),
} })
const read = {index:1,entry:{type:'tool',name:'search_commands',error:false,result:'{}'}}

test('corrected unit on the same target resolves earlier attempts, preserving their error flag', () => {
  const failed=command(0,true), retry=command(2,false)
  assert.deepEqual([...recoveredToolErrors([failed,read,retry])],[0])
  assert.equal(failed.entry.error,true)
})
test('unrelated success, different target, selections and changed context do not hide failure', () => {
  for (const overrides of [{layer:8},{field:'other'},{property:'perimeter'},{scope:'selected'}]) {
    assert.equal(recoveredToolErrors([command(0,true),command(1,false,overrides)]).size,0)
  }
  assert.equal(recoveredToolErrors([command(0,true),read]).size,0)
  assert.equal(recoveredToolErrors([command(0,true),{index:1,entry:{type:'tool',name:'run_command',summary:'map.activate {}',error:false}},command(2,false)]).size,0)
  assert.equal(recoveredToolErrors([command(0,true),{index:1,entry:{type:'user',text:'下一步'}},command(2,false)]).size,0)
})
test('truncated arguments, missing layer, failed/empty result, and other error causes stay visible', () => {
  const failed=command(0,true)
  const truncated={...failed,entry:{...failed.entry,summary:'edit.calculateGeometry {"layer":7…'}}
  assert.equal(recoveredToolErrors([truncated,command(1,false)]).size,0)
  assert.equal(recoveredToolErrors([command(0,true,{layer:undefined}),command(1,false,{layer:undefined})]).size,0)
  for (const result of ['{}','{"field":"area_km2","rows":0}','{"field":"other","rows":3731}']) {
    assert.equal(recoveredToolErrors([failed,{...command(1,false),entry:{...command(1,false).entry,result}}]).size,0)
  }
  assert.equal(recoveredToolErrors([{...failed,entry:{...failed.entry,result:'invalid coordinates'}},command(1,false)]).size,0)
  assert.equal(recoveredToolErrors([failed,command(1,true)]).size,0)
})
