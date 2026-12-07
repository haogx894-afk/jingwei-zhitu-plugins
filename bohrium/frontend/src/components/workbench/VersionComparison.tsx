import RecipeReports from './RecipeReports'
import { useEffect, useRef, useState } from 'react'
import { apiError } from '@/api/client'
import { SERVICE_PREFIX, deploymentHeaders } from '@/api/deployment'
import { download, errorText } from './types'

type Version = { id: string; name: string; revision: number }
type Value = { type: string; value: string; truncated?: boolean }
type Difference = {
  algorithm: string; summary: string; scope: string; change: string; coverage: string
  before: { name: string; revision: number; sha256: string }
  after: { name: string; revision: number; sha256: string }
  omitted: number; changes: { path: string; label: string; group: string; before: Value; after: Value; unit?: string }[]
  unverified: { path: string; reason: string }[]
}

/** Reads fixed cloud snapshots; never restores a version into the live canvas. */
export default function VersionComparison({ base, versions }: { base: string; versions: Version[] }) {
  const [before, setBefore] = useState(''), [after, setAfter] = useState('')
  const [result, setResult] = useState<Difference | null>(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const cancel = () => { pending.current?.abort(); pending.current = null; setBusy(false) }
  useEffect(() => () => { pending.current?.abort() }, [base])
  function select(side: 'before' | 'after', value: string) {
    cancel(); setResult(null); setError('')
    if (side === 'before') setBefore(value); else setAfter(value)
  }
  async function compare() {
    cancel()
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError(''); setResult(null)
    try {
      const response = await fetch(`${SERVICE_PREFIX}/api${base}/version-diff`, {
        method: 'POST', signal: controller.signal, cache: 'no-store',
        headers: deploymentHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ before, after: after || null }),
      })
      if (!response.ok) throw await apiError(response, '版本比较失败')
      const value = await response.json()
      if (pending.current === controller) setResult(value)
    } catch (e) {
      if (!controller.signal.aborted && pending.current === controller) setError(errorText(e))
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }
  const display = (value: Value) => `${value.value}${value.truncated ? '…（已截断）' : ''}`
  const report = () => result ? [
    `${result.before.name}（修订 ${result.before.revision}） → ${result.after.name}（修订 ${result.after.revision}）`,
    result.summary, result.scope,
    ...result.changes.map(c => `${c.label}: ${display(c.before)} → ${display(c.after)}${c.unit ? ` ${c.unit}` : ''}`),
    ...result.unverified.map(c => `未核对 ${c.path}: ${c.reason}`),
    `省略详情：${result.omitted}；算法：${result.algorithm}`,
    `修改前 SHA-256：${result.before.sha256}`, `修改后 SHA-256：${result.after.sha256}`,
  ].join('\n') : ''
  return <section className="wb-version-diff" aria-label="版本差异说明">
    <b>比较已保存版本</b>
    <p className="wb-muted">比较不会恢复或修改工程。当前选项指云端已保存内容，不包含未保存草稿。</p>
    <div className="wb-actions">
      <label>修改前<select aria-label="修改前" value={before} onChange={e => select('before', e.target.value)}>
        <option value="">选择命名版本</option>
        {versions.map(v => <option key={v.id} value={v.id}>{v.name} · 修订 {v.revision}</option>)}
      </select></label>
      <label>修改后<select aria-label="修改后" value={after} onChange={e => select('after', e.target.value)}>
        <option value="">当前已保存工程</option>
        {versions.map(v => <option key={v.id} value={v.id}>{v.name} · 修订 {v.revision}</option>)}
      </select></label>
      <button disabled={!before || busy} onClick={() => void compare()}>比较差异</button>
      {busy && <button onClick={cancel}>取消比较</button>}
    </div>
    <p role="status" aria-live="polite">{busy ? '正在读取快照并比较…' : result?.summary}</p>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {result && <>
      <p>{result.before.name}（修订 {result.before.revision}） → {result.after.name}（修订 {result.after.revision}）</p>
      <p className="wb-muted">{result.scope}</p>
      <div className="wb-actions">
        <button onClick={() => download(JSON.stringify(result, null, 2), '版本差异.json')}>下载差异 JSON</button>
        <button onClick={() => download(report(), '版本差异.txt')}>下载差异说明</button>
      </div>
      <div className="wb-diff-rows">
        {result.changes.map((c, i) => <div className="wb-diff-row" key={i}>
          <b>{c.label}{c.unit ? ` · ${c.unit}` : ''}</b>
          <span>修改前：{display(c.before)}</span><span>修改后：{display(c.after)}</span>
          <details><summary>查看属性路径</summary><code>{c.path}</code></details>
        </div>)}
      </div>
      {result.omitted > 0 && <p>另有 {result.omitted} 项详情未展示，不能据此认为其余内容未变化。</p>}
      {result.unverified.length > 0 && <details open><summary>未核对范围</summary>
        <ul>{result.unverified.map((item, i) => <li key={i}><code>{item.path}</code>：{item.reason}</li>)}</ul>
      </details>}
    </>}
    <RecipeReports key={base} base={base} />
  </section>
}
