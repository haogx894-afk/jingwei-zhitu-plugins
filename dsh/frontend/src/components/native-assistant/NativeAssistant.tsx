import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { createNativeGISHost } from '@/api/nativeGISHost'
import { Icon } from './Icon'
import { AssistantMarkdown } from './AssistantMarkdown'
import { ExecutionProcess, type Entry, type ProcessEntry } from './ExecutionProcess'
import './assistant.css'
import './attachments.css'
import './design-parity.css'
import { useAssistantAttachments } from './useAssistantAttachments'
import { AttachmentTray, AttachmentManager } from './AttachmentManager'
import AssistantTab from './AssistantTab'
import { useAssistantWidth } from './useAssistantWidth'
import { recoveredToolErrors, toolErrorHint } from './toolRecovery'

type Host = ReturnType<typeof createNativeGISHost>
type Snapshot = {
  attachment_client_id?: string; dark?: boolean; ui_scale?: number; open: boolean; focus: boolean; busy: boolean; compacting: boolean; paused: boolean; generation: number; serial: number;
  pending: { what: string; why: string } | null; preview: string | null; draft: string; scope: string; font: number;
  history: { id: number; title: string }[]; model: string; models: string[]; conversation: { entries: Entry[] };
  task: { rounds: number; round_limit: number; calls: number; call_limit: number }; undo_entry: number | null;
  undo_available: boolean; undo_blocked: string | null; undone: number | null;
}
type Values = Record<string, unknown>
type Change = { element: number; before: Values; after: Values }
type ChangeResult = { layout: number; changes: Change[]; warnings?: unknown[]; checks?: Record<string, boolean> }
function parsed(text?: string): Values | null { try { const v = JSON.parse(text || ''); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null } }
function changes(e: Entry): ChangeResult | null {
  if (e.error || e.name !== 'run_command' || !e.summary?.startsWith('layout.edit')) return null
  const v = parsed(e.result)
  if (!v || !Number.isInteger(v.layout) || !Array.isArray(v.changes) || !v.changes.length || v.changes.length > 64) return null
  if (!v.changes.every(c => c && Number.isInteger(c.element) && c.before && c.after)) return null
  return v as ChangeResult
}
function flat(v: Values, prefix = '', out: Values = {}, depth = 0) {
  for (const [k, value] of Object.entries(v)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (value && typeof value === 'object' && !Array.isArray(value) && depth < 8) flat(value as Values, key, out, depth + 1)
    else out[key] = value
  }
  return out
}
const labels: Record<string, [string, string]> = { 'typography.title.font':['标题字体',''], 'typography.title.font_name':['标题字体名称',''], 'typography.labels.font':['条目 / 刻度字体',''], 'typography.labels.font_name':['条目 / 刻度字体名称',''], 'typography.title.size':['标题字号','pt'], 'typography.title.color':['标题颜色',''], 'typography.title.bold':['标题加粗',''], 'typography.labels.size':['条目 / 刻度字号','pt'], 'typography.labels.color':['条目 / 刻度颜色',''], 'typography.labels.bold':['条目 / 刻度加粗',''], x: ['横向位置 X', 'mm'], y: ['纵向位置 Y', 'mm'], w: ['宽度', 'mm'], h: ['高度', 'mm'],
  'kind.Text.size': ['字号', 'pt'], 'kind.Text.text': ['文字', ''], 'kind.Legend.title': ['图例标题', ''], 'printing.widthPt': ['线宽', 'pt'], name: ['名称', ''], visible: ['可见', ''] }
function value(v: unknown, unit: string) {
  if (v === undefined || v === null) return '沿用默认'
  if (typeof v === 'boolean') return v ? '是' : '否'
  if (Array.isArray(v) && v.length === 4 && v.every(n => typeof n === 'number' && n >= 0 && n <= 255)) return '#' + v.slice(0, v[3] === 255 ? 3 : 4).map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `${typeof v === 'string' ? v === 'Sans' ? '默认无衬线' : v : JSON.stringify(v)}${unit ? ' '+unit : ''}`
}

function asset(v: Values | null): v is Values & { url: string; format: string } { return !!v && typeof v.url === 'string' && /^\/api\/assets\/[0-9a-f-]{36}\/file$/i.test(v.url) && ['png','pdf','svg'].includes(String(v.format)) }

export default function NativeAssistant({ host, ready, onAttach, onConnection, onBusy }: { host: Host | null; ready: boolean; onAttach: () => void; onConnection?: () => void; onBusy?: (busy: boolean) => void }) {
  const [activeSkill,setActiveSkill]=useState('')
  useEffect(()=>{const receive=(e:Event)=>setActiveSkill(String((e as CustomEvent).detail||''));window.addEventListener('jwzt-active-skill',receive);return()=>window.removeEventListener('jwzt-active-skill',receive)},[])
  const [state, setState] = useState<Snapshot | null>(null)
  const latest = useRef<Snapshot | null>(null)
  const attachments = useAssistantAttachments(host, state?.attachment_client_id)
  const [attachmentOpen,setAttachmentOpen] = useState(false), [richDocuments,setRichDocuments] = useState(true)
  const fileInput = useRef<HTMLInputElement>(null)

  const [draft, setDraft] = useState(''); const draftRef = useRef(''); const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [popover, setPopover] = useState<'history' | 'settings' | null>(null)
  const [modal, setModal] = useState<'memory' | string | null>(null)
  const [error, setError] = useState(''); const [toast, setToast] = useState(''); const [working, setWorking] = useState(false)
  const locked = working || attachments.sending || !!state?.busy
  const [unread, setUnread] = useState(0); const seen = useRef(0)
  const [memoryStart, setMemoryStart] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null); const messages = useRef<HTMLDivElement>(null); const input = useRef<HTMLTextAreaElement>(null)
  const restoreFocus = useRef<HTMLElement | null>(null); const dialog = useRef<HTMLDivElement>(null)
  const sizing = useAssistantWidth(root, !!state?.focus)
  const atBottom = useRef(true); const scroll = useRef(0); const lastSerial = useRef<number | null>(null)
  const lastOpen = useRef(true)
  const accept = (next: Snapshot) => {
    const changed = lastSerial.current !== next.serial
    if (changed) { lastSerial.current = next.serial; draftRef.current = next.draft; setDraft(next.draft); atBottom.current = true; scroll.current = 0 }
    const n = next.conversation.entries.filter(e => e.type === 'assistant' || e.type === 'error' || e.name === 'host_export').length
    if (next.open) { seen.current = n; setUnread(0) } else setUnread(Math.max(0, n - seen.current))
    latest.current = next; setState(next); onBusy?.(next.busy)
  }
  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  async function action(name: string, params: Record<string, unknown> = {}) {
    if (!host || !latest.current) return
    setWorking(true); setError('')
    try {
      if (draftTimer.current) { clearTimeout(draftTimer.current); draftTimer.current = null }
      if (['new','switch'].includes(name)) await host.assistantAction({ action: 'draft', generation: latest.current.generation, text: draftRef.current })
      const next: Snapshot = await host.assistantAction({ action: name, generation: latest.current.generation, ...params })
      accept(next)
      if (name === 'send') { draftRef.current = ''; setDraft(''); atBottom.current = true }
      if (['new','switch'].includes(name)) { setPopover(null); setModal(null); input.current?.focus() }
      return next
    } catch (e) { report(e) } finally { setWorking(false) }
  }
  useEffect(() => {
    if (!host || !ready || !root.current) return
    let stopped = false, timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try { const next = await host.assistantSnapshot(); if (!stopped) accept(next) } catch (e) { if (!stopped) report(e) }
      if (!stopped) timer = setTimeout(poll, latest.current?.busy ? 250 : 750)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer); if (draftTimer.current) clearTimeout(draftTimer.current) }
  }, [host, ready])
  useEffect(() => {
    if (!host || !ready) return
    const frame = requestAnimationFrame(() => {
      void host.assistantAction({ action: 'presentation', width: sizing.width / (state?.ui_scale || 1) }).catch(report)
    })
    return () => cancelAnimationFrame(frame)
  }, [host, ready, sizing.width, state?.ui_scale])
  useEffect(() => {
    const el = messages.current; if (!el || !state?.open) { lastOpen.current = false; return }
    if (!lastOpen.current) el.scrollTop = scroll.current
    else if (atBottom.current) el.scrollTop = el.scrollHeight
    lastOpen.current = true
  }, [state?.conversation, state?.open, state?.preview])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 3200); return () => clearTimeout(t) }, [toast])
  useEffect(() => {
    if (!modal) return
    restoreFocus.current = document.activeElement as HTMLElement
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => restoreFocus.current?.focus()
  }, [modal])
  useEffect(() => {
    if (!popover) return
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest('.popover,[data-pop]')) setPopover(null) }
    document.addEventListener('pointerdown', close); return () => document.removeEventListener('pointerdown', close)
  }, [popover])
  useEffect(() => { const el=input.current;if(!el)return;el.style.height='60px';el.style.height=`${Math.min(140,Math.max(60,el.scrollHeight))}px` }, [draft])
  const setText = (text: string) => {
    draftRef.current = text; setDraft(text)
    if (draftTimer.current) clearTimeout(draftTimer.current)
    draftTimer.current = setTimeout(() => { if (host && latest.current) void host.assistantAction({ action: 'draft', text, generation: latest.current.generation }).catch(report) }, 200)
  }
  async function sendDraft() {
    if (!draftRef.current.trim()) return
    if (!attachments.selected.length && !attachments.pending.length) { await action('send',{text:draftRef.current}); return }
    setError(''); setWorking(true)
    try {
      if (draftTimer.current) { clearTimeout(draftTimer.current); draftTimer.current=null }
      const next = await attachments.submit(draftRef.current)
      accept(next); draftRef.current=''; setDraft(''); atBottom.current=true
    } catch(e) { report(e) } finally { setWorking(false) }
  }

  async function pane(params: Record<string, unknown>) {
    if (!host) return
    try { await host.assistantPane(params); accept(await host.assistantSnapshot()) } catch (e) { report(e) }
  }
  async function collapse() {
    if (messages.current) scroll.current = messages.current.scrollTop
    setPopover(null); setModal(null); await pane({ close: true })
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.rail-open')?.focus())
  }
  async function open() { await pane({ open: true }); requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.close-assistant')?.focus()) }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); setToast('已复制') } catch { setToast('复制失败，可选中文字手动复制') } }
  const safePreview = (url: string) => setModal(url)
  const compactFeedback = memoryStart === null ? [] : state?.conversation.entries.slice(memoryStart).filter(e => ['note','error'].includes(e.type)) ?? []
  function changeCard(result: ChangeResult, index: number) {
    const rows = result.changes.flatMap(c => {
      const before = flat(c.before), after = flat(c.after)
      return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
        .filter(k => !(before[k] == null && after[k] == null))
        .filter(k => !(before[k] === undefined && k.startsWith('typography.') && k.endsWith('.font') && after[k] === 'Sans')).map(k => {
        const [label, unit] = labels[k] || [k, '']
        return <tr key={`${c.element}:${k}`}><td>{String(c.after.name || `对象 ${c.element}`)}<span className="cell-label">{label}</span></td><td>{value(before[k],unit)}</td><td>{value(after[k],unit)}</td></tr>
      })
    })
    return <div className="change" data-testid="change-card"><div className="change-title"><Icon name="check"/><span>本次修改</span><span className="tag">{state?.undone === index ? '已撤销' : '已完成'}</span></div>
      <div className="table-wrap"><table><thead><tr><th>对象 / 属性</th><th>修改前</th><th>修改后</th></tr></thead><tbody>{rows}</tbody></table></div>
      <div className="table-actions"><button onClick={() => void action('locate',{entry:index})}><Icon name="pin"/>在图中定位</button><button disabled={working || state?.busy || !state?.undo_available || state.undo_entry !== index} title={state?.undo_entry === index ? state.undo_blocked || '撤销这一批修改' : '仅最新且未发生后续修改的操作可直接撤销'} onClick={() => void action('undo',{entry:index})}><Icon name="undo"/>{state?.undone === index ? '已撤销' : '撤销这次修改'}</button></div></div>
  }
  function failureCard(e: Entry, index: number) {
    const message = toolErrorHint(e) || String(parsed(e.result)?.error || e.result || '')
    const id = /element (\d+) would be outside the page/.exec(message)?.[1]
    const before = [...(state?.conversation.entries.slice(0,index) || [])].reverse().find(v=>v.summary?.startsWith('layout.inspect'))
    const inspected = parsed(before?.result)
    const elements = Array.isArray(inspected?.elements) ? inspected.elements as {element:number;properties:Values}[] : undefined
    const element = elements?.find(v=>v && String(v.element)===id)?.properties
    const requested = parsed(e.summary?.slice(e.summary.indexOf('{')))
    const edits = Array.isArray(requested?.edits) ? requested.edits as {element:number;set?:Values}[] : []
    const edit = edits.find(v=>v && String(v.element)===id)
    const page = inspected?.page as Values | undefined
    if (id && element && page && typeof edit?.set?.x==='number') {
      const name=String(element.name || `对象 ${id}`)
      return <><div className="reply"><p>这个位置会让{name}超出页面，<strong>本次没有修改</strong>。</p></div><div className="notice" role="alert"><strong>{name}放不下</strong>页面宽 {String(page.width)} mm，{name}宽 {String(element.w)} mm。横向位置 {edit.set.x} mm 超出了可放置范围。</div>
        <div className="change"><div className="change-title">{name} · 横向位置 X<span className="tag">未应用</span></div><div className="table-wrap"><table><thead><tr><th>你要求的位置</th><th></th><th>当前保留的位置</th></tr></thead><tbody><tr><td>{edit.set.x} mm</td><td></td><td>{String(element.x)} mm</td></tr></tbody></table></div></div>
        <p>如果是想放在右侧，可以指定距右边的距离。</p><button className="suggestion" onClick={()=>{setText(`把${name}（元素 ${id}）放到距页面右边 5 毫米的位置`);input.current?.focus()}}>改为距页面右边 5 mm</button></>
    }
    return <details className="notice compact-notice" role="alert"><summary>本步执行失败 · 查看原因</summary><p>{message || '未收到有效结果，请展开执行过程查看详情。'}</p></details>
  }
  function renderEntry(e: Entry, index: number, grouped = false) {
    if (e.type === 'user') return <div className="user" key={index}>{e.text}</div>
    if (e.type === 'assistant') return <div key={index}><div className="reply-mark"><Icon name="spark"/><span>AI 助手</span></div><div className="reply"><AssistantMarkdown text={e.text || ''}/></div>{!grouped && <div className="message-actions"><button onClick={() => void copy(e.text || '')}><Icon name="copy"/>复制结果</button><button data-pop onClick={() => setPopover('history')}><Icon name="history"/>查看对话历史</button></div>}</div>
    if (e.type === 'note') return <div className="memory-note" key={index}>{e.text}</div>
    if (e.type === 'error') return <details className="notice compact-notice" role="alert" key={index}><summary>请求未完成 · 查看原因</summary><p>{e.text}</p><p>已完成的结果保留，可在当前对话继续。</p></details>
    const result = changes(e), v = parsed(e.result)
    if (e.name === 'host_export' && asset(v)) return <div className="export-card" key={index}><div className="export-top">{v.format === 'png' ? <img src={v.url.replace('/file','/thumbnail?size=160')} alt="导出图稿缩略图" onError={event => { event.currentTarget.alt = '缩略图暂不可用，可查看原文件' }}/> : <Icon name="file"/>}<div><strong>当前图稿.{v.format}</strong><p>{v.format === 'png' ? `PNG · ${String(v.width)} × ${String(v.height)} px` : v.format === 'svg' ? 'SVG · 可编辑矢量图稿' : 'PDF · 可打印文档'}</p><p>已保留在工程导出记录中</p></div></div><div className="export-actions"><button onClick={() => safePreview(v.url)}><Icon name="eye"/>查看预览</button><a className="button" href={`${v.url}?download=true`} download target="_blank" rel="noreferrer"><Icon name="download"/>下载 {v.format.toUpperCase()}</a></div></div>
    return <div className="tool-entry" key={index}>{result && changeCard(result,index)}{result?.checks?.requestedNumericValuesApplied && <div className="verified"><Icon name="check"/>{result.checks.pageBoundsChecked && !result.warnings?.length ? '实际数值已核对，未越出页面' : '实际数值已核对，请查看执行详情中的提示'}</div>}{result?.checks?.untargetedElementsUnchanged && result.checks.sourceDataUnchanged && <p className="scope-note">源数据和其他对象保持不变。</p>}{e.error && failureCard(e,index)}
      </div>
  }
  function conversation() {
    const groups: ProcessEntry[][] = []
    state?.conversation.entries.forEach((entry,index) => {
      if (entry.type === 'user' || !groups.length) groups.push([])
      groups.at(-1)!.push({entry,index})
    })
    return groups.map((group,groupIndex) => {
      const active = groupIndex === groups.length - 1
      const running = active && !!state?.busy
      const lastTool = group.findLastIndex(({entry}) => entry.type === 'tool' && entry.name !== 'host_export')
      // A model message before a subsequent tool call is a public progress update,
      // not another final answer. During execution, keep these inside the process.
      const replies = group.filter(({entry},i) => entry.type === 'assistant' && entry.text && !running && i > lastTool)
      const replyIndices = new Set(replies.map(v => v.index))
      const process = group.filter(({entry,index}) => entry.type === 'tool' || (entry.type === 'assistant' && entry.text && !replyIndices.has(index)))
      const recovered = recoveredToolErrors(group)
      const cards = group.filter(({entry:e,index}) => e.type === 'tool' && (changes(e) || e.name === 'host_export' || (e.error && !running && !recovered.has(index))))
      return <section className="conversation-turn" key={`${state?.serial}:${groupIndex}`}>
        {group.filter(({entry:e})=>e.type==='user').map(({entry,index})=>renderEntry(entry,index))}
        {(process.length > 0 || running) && <ExecutionProcess entries={process} recovered={recovered} running={running}
          paused={active && !!state?.paused} compacting={active && !!state?.compacting} pending={active && !!state?.pending}
          onCopy={text => { void copy(text) }}/>}
        {replies.map(({entry,index})=>renderEntry(entry,index,true))}
        {cards.map(({entry,index})=>renderEntry(entry,index))}
        {!!replies.length && <div className="message-actions"><button onClick={()=>void copy(replies.map(v=>v.entry.text).join('\n'))}><Icon name="copy"/>复制结果</button><button data-pop onClick={()=>setPopover('history')}><Icon name="history"/>查看对话历史</button></div>}
        {!!replies.length && group.some(({entry:e})=>e.type==='tool'&&!e.error&&(e.name==='host_export'||e.summary?.startsWith('layout.'))) && <div className="message-actions"><button onClick={()=>window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'methods'}))}>查看制图依据</button><button disabled={locked} onClick={()=>window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'saveStyle'}))}>保存这套设置</button></div>}
        {group.filter(({entry:e})=>['note','error'].includes(e.type)).map(({entry,index})=>renderEntry(entry,index))}
      </section>
    })
  }

  return <div className={`gis-assistant${sizing.dragging ? ' resizing' : ''}`} ref={root} data-full-width={sizing.narrow} onKeyDown={e => {
    if (e.key === 'Escape') { setAttachmentOpen(false); setModal(null); setPopover(null); setDeleting(null) }
    if (e.key === 'Tab' && modal && dialog.current) {
      const items = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,select,textarea,summary,iframe')].filter(el => el.getClientRects().length)
      const first = items[0], last = items.at(-1)
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
  }}>
    {state && <><aside className={`ai${state.focus ? ' focus' : ''}`} id="gis-ai" aria-label="AI 助手" hidden={!state.open} style={{'--chat-font':`${state.font}px`,width:sizing.width} as CSSProperties}>
      {!sizing.narrow && <div className="assistant-resizer" role="separator" tabIndex={0} aria-label="调整 AI 助手宽度" aria-orientation="vertical" aria-controls="gis-ai" aria-valuemin={sizing.minimum} aria-valuemax={sizing.maximum} aria-valuenow={Math.round(sizing.width)} aria-valuetext={`AI 助手宽度 ${Math.round(sizing.width)} 像素`} title="左右拖动调整宽度；方向键微调，双击恢复默认" {...sizing.separator}/>}
      <div className="ai-header compact-header"><div className="assistant-identity" title={state.scope}><strong><Icon name="assistant"/>AI 助手</strong><button className="compact-model" onClick={onConnection} title="API Key 与模型设置">{state.model}</button></div><span className="grow"/>
        <button className="icon-btn" data-pop aria-label="历史对话" title="历史对话" onClick={()=>setPopover(popover==='history'?null:'history')}><Icon name="history"/></button>
        <button className="icon-btn" aria-label="新对话" title={attachments.hasDraft?'请先发送或移除草稿附件':'新对话'} disabled={locked||attachments.hasDraft} onClick={()=>void action('new')}><Icon name="plus"/></button>
        <button className="icon-btn" aria-label="总结与提炼 Skill" disabled={locked} title="总结对话 / 提炼 Skill" onClick={()=>window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'summary'}))}><Icon name="bookmark"/></button>

        <button className="icon-btn" data-pop aria-label="助手设置" title="助手设置与 API Key" onClick={()=>setPopover(popover==='settings'?null:'settings')}><Icon name="settings"/></button>
        <button className="icon-btn close-assistant" aria-label="收起 AI 助手" title="收起 AI 助手" onClick={()=>void collapse()}><Icon name="chevron"/></button>
      </div>

      {error && <div className="error-banner" role="alert">{error}<button onClick={() => setError('')}>关闭</button></div>}
      <div className="messages" ref={messages} onScroll={e => { const el=e.currentTarget; scroll.current=el.scrollTop; atBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<35 }}><div className="messages-inner">
        {!state.conversation.entries.length && <p className="empty">描述你的 GIS 分析、制图或地图调整要求。</p>}
        {conversation()}
        {state.preview && <div className="reply streaming-reply"><AssistantMarkdown text={state.preview}/></div>}

        {state.paused && !state.busy && <button className="suggestion" onClick={() => void action('send',{text:'继续未完成任务；保留成功结果，若预算已用尽则增加一份执行预算。'})}>继续这个任务</button>}
      </div></div>
      <input ref={fileInput} type="file" multiple hidden accept=".geojson,.json,.csv,.zip,.gpkg,.tif,.tiff,.txt,.md,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.bmp" aria-label="上传聊天附件" onChange={e=>{const chosen=Array.from(e.target.files||[]);e.target.value='';void attachments.add(chosen,richDocuments)}}/>
      {(state.busy || state.compacting || state.pending) && <div className="task-status"><span className="square-progress" aria-hidden="true">{Array.from({length:8},(_,i)=><i key={i} style={{animationDelay:`${i*.12}s`}}/>)}</span><span role="status" aria-live="polite">{state.pending?'等待操作确认':state.compacting?'正在整理对话记忆':state.preview?'正在生成回复':state.conversation.entries.at(-1)?.type==='tool'?'正在回读工具结果并继续任务':'正在思考并处理请求'}</span><button disabled={working} onClick={()=>void action('stop')}>停止</button></div>}
      <div className="composer"><div className="composer-inner">
        {(attachments.progress||attachments.pending.some(p=>p.sending)||attachments.chosen.some(f=>['queued','parsing'].includes(f.stage)))&&<div className="attachment-progress" role="status"><span className="square-progress" aria-hidden="true">{Array.from({length:8},(_,i)=><i key={i} style={{animationDelay:`${i*-.12}s`}}/>)}</span>{attachments.progress||(attachments.pending.some(p=>p.sending)?'正在上传文件':'正在解析附件')}</div>}
        {attachments.error&&<div className="attachment-inline-error" role="alert">{attachments.error}<button onClick={attachments.clearError} aria-label="关闭附件提示">×</button></div>}

        {state.pending && <div className="notice pending"><strong>允许这项操作？</strong><p>{state.pending.why}</p><pre>{state.pending.what}</pre><button disabled={working} onClick={() => void action('approve',{allow:true})}>允许这一次</button><button disabled={working} onClick={() => void action('approve',{allow:false})}>拒绝</button></div>}
        <div className="box" onDragOver={e=>{if(!locked&&e.dataTransfer.types.includes('Files')){e.preventDefault();e.currentTarget.classList.add('drop-target')}}} onDragLeave={e=>e.currentTarget.classList.remove('drop-target')} onDrop={e=>{e.preventDefault();e.currentTarget.classList.remove('drop-target');if(!locked)void attachments.add(Array.from(e.dataTransfer.files),richDocuments)}}>
          <AttachmentTray controller={attachments} locked={locked} onOpen={()=>setAttachmentOpen(true)}/>
          <textarea ref={input} aria-label="描述下一步要求" placeholder="描述分析、制图、修改或 Skill 要求…" value={draft} maxLength={6000} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!locked && draft.trim() && !attachments.blocked) void sendDraft() } }}/>
          <div className="box-foot">{activeSkill&&<button className="active-skill-chip" onClick={()=>window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'skills'}))} title="当前工程助手采用的 Skill；仅在适用时使用">Skill · {activeSkill}</button>}<button className="icon-btn" aria-label="添加聊天附件" title="选择文件，可多选或拖入" disabled={locked||attachments.loading} onClick={()=>fileInput.current?.click()}><Icon name="plus"/></button><button className="icon-btn" aria-label="附件管理" title="当前对话的附件" onClick={()=>setAttachmentOpen(true)}><Icon name="file"/></button><span className="hint">Shift + Enter 换行</span><button className="send" aria-label="发送 ↑" title={attachments.blocked?'请先处理未就绪的附件':'发送'} disabled={locked||attachments.sending||!draft.trim()||attachments.blocked} onClick={()=>void sendDraft()}><Icon name="send"/></button></div>
        </div>

      </div></div>
      {popover && <div className="popover"><div className="pophead"><h3>{popover==='history' ? '当前工程的历史对话' : '助手设置'}</h3><button aria-label="关闭小面板" onClick={() => setPopover(null)}>×</button></div>{popover==='history' ? <>
        <button className="connection-link" onClick={()=>{setPopover(null);window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'summary'}))}}>总结对话 / 提炼 Skill…</button><div className="history-item selected">{state.conversation.entries.find(e=>e.type==='user')?.text?.slice(0,32) || '新对话'}<span>当前对话</span></div>
        {[...state.history].reverse().map(c => <div className="history-line" key={c.id}><button className="history-item" disabled={state.busy || working || attachments.hasDraft} title={attachments.hasDraft?'请先发送或移除草稿附件':undefined} onClick={() => void action('switch',{id:c.id})}>{c.title}<span>打开历史，工程保持当前状态</span></button><button className="history-delete" disabled={state.busy || working} onClick={() => { if (deleting===c.id) { void action('delete',{id:c.id}); setDeleting(null) } else setDeleting(c.id) }}>{deleting===c.id ? '确认删除' : '删除'}</button></div>)}
        <p>{state.history.length ? '历史对话留在助手里打开，不自动重跑旧任务。' : '新建对话时，会将当前消息和草稿存入历史。'}</p></> : <>
        <button className="connection-link" onClick={()=>{setPopover(null);window.dispatchEvent(new CustomEvent('jwzt-workbench-open',{detail:'skills'}))}}>当前 Skill 与 Skill 库…</button><button className="connection-link" onClick={() => { setPopover(null); onConnection?.() }}>API Key、提供商与模型设置…</button>
        <button className="connection-link" onClick={()=>{setPopover(null);void pane({open:true,focus:!state.focus})}}>{state.focus?'返回地图并排':'放大对话区域'}</button>
        <label>对话字号</label><div className="row">{[14,16,18].map(n=><button key={n} className={state.font===n?'on':''} onClick={()=>void action('font',{font:n})}>{n===14?'小':n===16?'标准':'大'}</button>)}</div><p>只调整助手中的阅读字号，不改变地图文字。</p>
        <div className="memory-box"><strong>对话记忆 · 长对话会自动整理</strong><p>用摘要帮助 AI 接着聊。不会清空眼前的聊天，也不修改地图。</p><button onClick={()=>{setPopover(null);setModal('memory')}}>整理对话记忆…</button><p>可能省略旧细节；精确修改仍需读取工程实值。</p></div></>}
      </div>}
    </aside>
    {!state.open && <AssistantTab onOpen={() => void open()} title={state.pending?'等待你的确认':unread?'有新结果':state.busy?'正在执行，收起不会停止任务':'展开 AI 助手'} badge={state.pending?'!':unread?String(Math.min(unread,9)):state.busy?'•':''}/>}
    </>}
    {attachmentOpen&&<AttachmentManager controller={attachments} onClose={()=>setAttachmentOpen(false)} onAdd={()=>fileInput.current?.click()} onMaterials={onAttach} onSettings={onConnection} locked={locked} rich={richDocuments} setRich={setRichDocuments}/>}
    {toast && <div className="toast" role="status">{toast}</div>}
    {modal && <div className="modal" role="dialog" aria-modal="true" aria-labelledby="gis-modal-title" onPointerDown={e=>{if(e.target===e.currentTarget)setModal(null)}}><div className="modal-card" ref={dialog}><div className="modal-head"><h2 id="gis-modal-title">{modal==='memory'?'整理对话记忆':'导出图稿预览'}</h2><button aria-label="关闭" onClick={()=>setModal(null)}><Icon name="close"/></button></div>
      {modal==='memory' ? <><div className="memory-status">长对话自动整理 · 手动整理仅在任务空闲时可用</div><p>对话太长时，AI 无法每次都带上全部旧消息。整理会请当前模型写一份摘要，用来接着完成任务。</p><ul><li>摘要重点保留你的目标、已做的事、决定和待办。</li><li>当前显示的聊天记录保留，地图与源数据不变。</li><li>摘要可能漏掉细节。对象、位置、字号和单位，以工程与工具回读为准。</li></ul><details className="details"><summary>现有策略如何工作</summary><p>自动整理先缩短旧工具输出；仍过长时再总结早期对话。手动整理直接总结已有对话。使用当前模型，会产生模型请求；服务拒绝过长输入时可能重试。</p><p>它不是完整记忆备份，也不代表对科研参数的核验。自动路径之前截短的内容并非无损保留。</p></details>
      {state?.compacting && <div className="memory-progress" role="status">正在整理记忆… 原对话保留。</div>}{!state?.compacting && compactFeedback.map((e,i)=><div className={e.type==='error'?'notice':'memory-summary'} role="status" key={i}>{e.text}</div>)}
      <div className="memory-actions"><button className="primary" disabled={working || state?.busy || !state?.conversation.entries.length} onClick={()=>{setMemoryStart(state?.conversation.entries.length || 0);void action('compact')}}>{state?.compacting?'正在整理…':state?.busy?'任务执行中，暂不可整理':'整理一次'}</button></div><p className="tiny">实际调用当前模型。失败时不采用无效摘要，可重试。</p></> : <><a className="button" href={modal} target="_blank" rel="noreferrer">打开原文件</a>{state?.conversation.entries.some(e=>{const v=parsed(e.result);return v?.url===modal && v.format==='pdf'})?<iframe title="PDF 图稿预览" src={modal} style={{width:'100%',height:'60vh',border:0}}/>:<img className="preview" src={modal} alt="导出图稿预览"/>}</>}
    </div></div>}
  </div>
}
