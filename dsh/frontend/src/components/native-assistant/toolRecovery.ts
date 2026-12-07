import type { Entry, ProcessEntry } from './ExecutionProcess'

function object(text?: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text || '')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch { return null }
}
function geometry(entry: Entry) {
  if (entry.type !== 'tool' || entry.name !== 'run_command' || !entry.summary?.startsWith('edit.calculateGeometry ')) return null
  const args = object(entry.summary.slice('edit.calculateGeometry '.length))
  // Summaries can be truncated. Never guess targets from partial JSON or an active selection.
  if (!args || args.layer === undefined || args.scope !== 'all' || typeof args.field !== 'string' || typeof args.property !== 'string') return null
  return args
}
const lookups = new Set(['search_commands', 'search_tools', 'describe_tool', 'list_layers', 'read_features'])
function lookup(entry: Entry) {
  return entry.type === 'assistant' || (entry.type === 'tool' && lookups.has(entry.name || ''))
}
export function unitError(entry: Entry) {
  return /unit does not match the property|invalid unit .* for property/.test(String(object(entry.result)?.error || entry.result || ''))
}
export function toolErrorHint(entry: Entry) {
  if (!unitError(entry)) return null
  const args = geometry(entry)
  return args?.property === 'area'
    ? '面积单位不匹配。平方千米的参数写作 km2，平方米写作 m2；本次计算没有写入数据。'
    : '计算单位与几何属性不匹配；面积、长度和坐标需要使用各自支持的单位。本次计算没有写入数据。'
}

/** Presentation only: preserve failed attempts and mark only evidence-backed retries.
 * Same explicit layer/field/property/all-feature scope, only unit changed, no intervening
 * edits or scope changes. Unknown tools/truncated history remain unresolved.
 */
export function recoveredToolErrors(entries: ProcessEntry[]): Set<number> {
  const recovered = new Set<number>()
  for (let i = 0; i < entries.length; i++) {
    const failed = entries[i]
    if (!failed.entry.error || !unitError(failed.entry)) continue
    const before = geometry(failed.entry)
    if (!before) continue
    const { unit: _unit, ...target } = before
    for (let j = i + 1; j < entries.length; j++) {
      const next = entries[j].entry
      if (lookup(next)) continue
      const args = geometry(next)
      if (!args) break
      const { unit: _nextUnit, ...nextTarget } = args
      const keys = Object.keys(target)
      if (keys.length !== Object.keys(nextTarget).length || !keys.every(k => JSON.stringify(target[k]) === JSON.stringify(nextTarget[k]))) break
      if (next.error) continue
      const result = object(next.result)
      if (result && result.field === before.field && typeof result.rows === 'number' && result.rows > 0 && result.ok !== false) recovered.add(failed.index)
      break
    }
  }
  return recovered
}
