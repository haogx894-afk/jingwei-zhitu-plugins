import { useEffect, useRef, useState } from 'react'
import { apiError } from '@/api/client'
import { SERVICE_PREFIX, deploymentHeaders } from '@/api/deployment'
import { download, errorText } from './types'

type Report = { execution_id: string; recipe: string; name: string; revision: number }

/** Read only: completed recipe receipts, never restore or replay an operation. */
export default function RecipeReports({ base }: { base: string }) {
  const [items, setItems] = useState<Report[] | null>(null)
  const [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  async function read(item?: Report) {
    pending.current?.abort()
    const controller = new AbortController(); pending.current = controller
    setBusy(true); setError('')
    try {
      const suffix = item ? `/${item.execution_id}/report` : ''
      const response = await fetch(`${SERVICE_PREFIX}/api${base}/scientific-recipes${suffix}`, {
        signal: controller.signal, headers: deploymentHeaders(), cache: 'no-store',
      })
      if (!response.ok) throw await apiError(response, '科研复现记录读取失败，请重试')
      const result = await response.json()
      if (controller.signal.aborted || pending.current !== controller) return
      if (item) download(JSON.stringify(result, null, 2), `${item.name}-科研复现.json`)
      else { setItems(result.items); setMore(result.has_more) }
    } catch (e) {
      if (!controller.signal.aborted && pending.current === controller) setError(errorText(e))
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }
  return <section aria-label="科研复现记录" aria-busy={busy}>
    <b>科研复现记录</b>
    <p className="wb-muted">查看已完成配方的输入来源、参数、实际输出与核验范围。像元核对不替代科学精度评定。</p>
    <button disabled={busy} onClick={() => void read()}>{items ? '刷新科研复现记录' : '查看科研复现记录'}</button>
    <p role="status" aria-live="polite">{busy ? '正在读取…' : items?.length === 0 ? '此工程尚无已完成的科研配方。可在 DSH 请求检查 DEM 并执行坡度配方。' : ''}</p>
    {error && <p role="alert" className="wb-error">{error}</p>}
    {items?.map(item => <div className="wb-actions" key={item.execution_id}>
      <span>{item.name} · 修订 {item.revision}</span>
      <button disabled={busy} onClick={() => void read(item)} aria-label={`下载 ${item.name} 科研复现记录`}>下载复现 JSON</button>
    </div>)}
    {more && <p className="wb-muted">当前展示最近 50 条；更早记录可通过执行编号读取。</p>}
  </section>
}
