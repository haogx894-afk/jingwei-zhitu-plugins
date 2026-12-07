import test from 'node:test'
import assert from 'node:assert/strict'
import { registerTools } from '../plugin/tools.js'

test('scientific tools preserve action and parameters; reports never dispatch edits', async () => {
  const tools = new Map(), dispatched = []
  registerTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {
    execute: async operation => { dispatched.push(operation); return {} },
  })
  const recipe = tools.get('jwzt_recipe'), provenance = tools.get('jwzt_provenance')
  for (const args of [{}, { action: 'script' }, { action: 'run', params: [] },
    { action: 'run', params: null }, { action: 'run', approved: true }]) {
    assert.throws(() => recipe.execute(args, {}))
  }
  assert.equal(dispatched.length, 0)
  const params = { layer: 'DEM', name: '坡度', elevation_unit: 'm', classes: 5 }
  for (const action of ['describe', 'check', 'run']) await recipe.execute({ action, params }, {})
  await provenance.execute({}, {})
  await provenance.execute({ id: '00000001-0000-4000-8000-000000000001' }, {})
  assert.deepEqual(dispatched, [
    ...['describe', 'check', 'run'].map(action => ({ kind: 'recipe', action, params })),
    { kind: 'provenance' }, { kind: 'provenance', id: '00000001-0000-4000-8000-000000000001' },
  ])
})

test('capability descriptions preserve proposed parameters without command execution', async () => {
  const tools = new Map(), dispatched = []
  registerTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {
    execute: async operation => { dispatched.push(operation); return {} },
  })
  const describe = tools.get('jwzt_describe')
  for (const params of [null, [], 'invalid']) assert.throws(() => describe.execute({ kind: 'command', id: 'raster.info', params }, {}))
  await describe.execute({ kind: 'tool', id: 'zonalStats' }, {})
  const params = { raster: '降水', polygons: '流域' }
  await describe.execute({ kind: 'tool', id: 'zonalStats', params }, {})
  assert.deepEqual(dispatched, [
    { kind: 'describe', capabilityKind: 'tool', id: 'zonalStats' },
    { kind: 'describe', capabilityKind: 'tool', id: 'zonalStats', params },
  ])
})

test('raster references reject ambiguous forms before dispatch and preserve actual names', async () => {
  const tools = new Map(), dispatched = []
  registerTools({ tools: { register: tool => tools.set(tool.name, tool) } }, {
    execute: async operation => { dispatched.push(operation); return { status: 'succeeded' } },
  })
  const command = tools.get('jwzt_command')
  for (const id of ['raster.function', 'raster.functionChain']) {
    for (const layer of [undefined, null, 8, { id: 8 }, { name: 'DEM' }, [], '', '  ']) {
      assert.throws(() => command.execute({ command: id, params: { layer } }, {}), /名称字符串/)
    }
  }
  assert.equal(dispatched.length, 0, 'invalid references never reach browser, approval or baseline creation')
  const params = { layer: '示例 DEM 90m', function: 'slope', zFactor: 1, name: '示例坡度（度）' }
  await command.execute({ command: 'raster.function', params, version_name: '计算坡度' }, {})
  assert.deepEqual(dispatched[0], { kind: 'command', command: 'raster.function', params, version_name: '计算坡度' })
  await command.execute({ command: 'layer.select', params: { layer: 8 } }, {})
  assert.equal(dispatched[1].params.layer, 8, 'other commands keep their supported numeric references')
})
