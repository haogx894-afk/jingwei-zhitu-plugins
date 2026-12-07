import assert from 'node:assert/strict'
import test from 'node:test'
import { styleDifferences } from '../src/components/workbench/operations.ts'

const source = { workspace: 'workspace-a', layout: 'layout-a' }
const element = (element: number, x: number) => ({ element, type: 'legend', properties: { x, y: 2, kind: { Legend: { title: null } } } })
const saved = { source, page: { width: 190, height: 199 }, elements: [element(0, 10), element(1, 20)], renderer: {} }

test('same-type removal and tiny changes preserve actual identity and precision', () => {
  const r = styleDifferences(saved, saved.page, [element(1, 20.00000001)], {}, source)
  assert.equal(r.unverified.length, 0)
  assert.equal(r.changes.length, 2)
  assert.equal(r.changes[0].label, '图例 #0')
  assert.equal(r.changes[0].after, '未设置')
  assert.equal(r.changes[1].before, '20')
  assert.equal(r.changes[1].after, '20.00000001')
  assert.match(r.changes[1].label, /#1.*mm/)
})

test('legacy, cross-project and duplicate identities never pair by order', () => {
  for (const before of [{ ...saved, source: undefined }, { ...saved, source: { ...source, workspace: 'other' } },
    { ...saved, elements: [element(1, 10), element(1, 20)] }, { ...saved, elements: [{ type: 'legend', properties: { x: 10 } }] }]) {
    const r = styleDifferences(before, saved.page, [element(1, 30)], {}, source)
    assert.equal(r.changes.length, 0)
    assert.equal(r.unverified.length, 1)
  }
})

test('reordering, null, missing and zero remain distinct; unsafe integers are not equality', () => {
  const r = styleDifferences(saved, saved.page, [element(1, 20), { ...element(0, 10), properties: { x: 10, y: 2, kind: { Legend: { title: 0 } } } }], {}, source)
  assert.equal(r.changes.length, 2)
  assert.equal(r.changes[0].before, 'null')
  assert.equal(r.changes[0].after, '0')
  assert.match(r.changes[1].label, /顺序/)
  const unsafe = styleDifferences(saved, saved.page, [element(0, 1e20), element(1, 20)], {}, source)
  assert.equal(unsafe.unverified.length, 1)
})
