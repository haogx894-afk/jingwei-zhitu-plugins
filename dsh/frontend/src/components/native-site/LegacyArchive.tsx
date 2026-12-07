import { SERVICE_PREFIX } from '@/api/deployment'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/api/client'
import type { Asset } from '@/api/assets'
import { errorMessage } from '@/hooks/useAuth'
import { AssistantMarkdown } from '@/components/native-assistant/AssistantMarkdown'

type Page<T> = { items: T[]; next_offset: number | null }
type Session = { id: string; title: string; updated_at: string }
type Message = { id: string; goal: string; reply: string; error: string | null; status: string }
type Run = { id: string; tool: string; status: string; error: string | null; assets: Asset[] }
const statuses: Record<string, string> = { queued: '当时等待执行', running: '当时未完成', succeeded: '已完成', failed: '失败', canceled: '已取消' }

function useArchivePage<T>(path: string, enabled: boolean) {
  return useInfiniteQuery({ queryKey: ['archive', path], initialPageParam: 0,
    queryFn: ({ pageParam }) => api.get<Page<T>>(`${path}?limit=50&offset=${pageParam}`),
    getNextPageParam: page => page.next_offset ?? undefined, enabled, retry: false })
}

function Downloads({ assets }: { assets: Asset[] }) {
  return <div className="project-list">{assets.map(a => <div className="project-row" key={a.id}>
    <span className="project-open">{a.image_format} · {new Date(a.created_at).toLocaleString('zh-CN')}</span>
    <a href={`${SERVICE_PREFIX}/api/assets/${a.id}/file?download=true`}>下载原文件</a>
  </div>)}</div>
}

export default function LegacyArchive({ sessionId, runId, enabled = true }: { sessionId?: string; runId?: string; enabled?: boolean }) {
  const [selected, setSelected] = useState(sessionId)
  const sessions = useArchivePage<Session>('/archive/sessions', enabled && !selected && !runId)
  const messages = useArchivePage<Message>(`/archive/sessions/${selected}/messages`, enabled && !!selected)
  const assets = useArchivePage<Asset>(`/archive/sessions/${selected}/assets`, enabled && !!selected)
  const run = useQuery({ queryKey: ['archive-run', runId], queryFn: () => api.get<Run>(`/archive/runs/${runId}`), enabled: enabled && !!runId, retry: false })
  const active = runId ? run : selected ? messages : sessions
  const error = active.error || (selected ? assets.error : null)
  return <>
    <p className="site-help">旧版对话与成果只读保留。状态反映最后一次记录；打开归档不会恢复执行，也不加入当前 GIS 上下文。</p>
    {error && <p className="site-warning" role="alert">{errorMessage(error)}</p>}
    {active.isLoading && <p role="status">正在读取归档…</p>}
    {runId ? run.data && <><strong>{run.data.tool} · {statuses[run.data.status] || run.data.status}</strong>{run.data.error && <p>{run.data.error}</p>}<Downloads assets={run.data.assets} /></> : selected ? <>
      <button onClick={() => setSelected(undefined)}>‹ 返回归档列表</button>
      <div className="archive-messages">{messages.data?.pages.flatMap(p => p.items).map(t => <article key={t.id}>
        <strong>你</strong><p>{t.goal}</p><strong>助手</strong><AssistantMarkdown text={t.reply || t.error || statuses[t.status] || t.status} />
        <small>{statuses[t.status] || t.status}</small>
      </article>)}</div>
      {messages.data?.pages[0].items.length === 0 && <p className="site-empty">没有对话消息。</p>}
      {messages.hasNextPage && <button disabled={messages.isFetchingNextPage} onClick={() => void messages.fetchNextPage()}>加载更多对话</button>}
      <p className="site-help">已有素材与成果</p>
      <Downloads assets={assets.data?.pages.flatMap(p => p.items) || []} />
      {assets.hasNextPage && <button disabled={assets.isFetchingNextPage} onClick={() => void assets.fetchNextPage()}>加载更多文件</button>}
    </> : <>
      <div className="project-list">{sessions.data?.pages.flatMap(p => p.items).map(s => <div className="project-row" key={s.id}>
        <button className="project-open" onClick={() => setSelected(s.id)}><strong>{s.title}</strong><small>{new Date(s.updated_at).toLocaleString('zh-CN')}</small></button>
      </div>)}</div>
      {sessions.data?.pages[0].items.length === 0 && <p className="site-empty">暂无旧版对话。</p>}
      {sessions.hasNextPage && <button disabled={sessions.isFetchingNextPage} onClick={() => void sessions.fetchNextPage()}>加载更早的对话</button>}
    </>}
  </>
}
