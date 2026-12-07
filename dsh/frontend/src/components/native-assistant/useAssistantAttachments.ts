import { SERVICE_PREFIX } from '@/api/deployment'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createAssistantFilesApi, type AssistantFile, type AttachmentCapabilities } from '@/api/assistantFiles'
import type { createNativeGISHost } from '@/api/nativeGISHost'

type Host = ReturnType<typeof createNativeGISHost>
type Pending = { id: string; file: File; error?: string; sending: boolean; rich: boolean }
const message = (e: unknown) => e instanceof Error ? e.message : String(e)
export const fileStage: Record<string,string> = { queued:'等待解析', uploading:'正在上传', parsing:'正在解析', ready:'已就绪', failed:'解析失败', cancel_requested:'正在取消', cancelled:'已取消' }
export function useAssistantAttachments(host: Host | null, clientId: string | undefined) {
  const api = useMemo(() => host ? createAssistantFilesApi(host.workspace) : null, [host])
  const [conversationId,setConversationId] = useState('')
  const [files,setFiles] = useState<AssistantFile[]>([]), [selected,setSelected] = useState<string[]>([])
  const [imports,setImports] = useState<string[]>([]), [pending,setPending] = useState<Pending[]>([])
  const [cap,setCap] = useState<AttachmentCapabilities | null>(null)
  const [error,setError] = useState(''), [progress,setProgress] = useState(''), [sending,setSending] = useState(false)
  const [loading,setLoading] = useState(false)
  const live = useRef(''), selection = useRef<string[]>([]), importSelection = useRef<string[]>([])
  const scope = `${host?.workspace}:${clientId}`
  function choose(ids: string[], importIds: string[]) {
    selection.current = ids; importSelection.current = importIds; setSelected(ids); setImports(importIds)
    host?.setSelectedAttachments(ids,importIds)
  }
  useEffect(() => {
    if (!api || !host || !clientId) return
    live.current = scope; let stopped = false; let timer: ReturnType<typeof setTimeout>
    setLoading(true); setFiles([]); setPending([]); setError(''); setConversationId(''); setSelected([]); setImports([])
    let id = '', first = true
    const poll = async () => {
      try {
        if (!id) id = (await api.createConversation(clientId)).id
        const [list, capabilities] = await Promise.all([api.list(id), first ? api.capabilities() : Promise.resolve(null)])
        if (stopped) return
        setConversationId(id); setFiles(list.items); if (capabilities) setCap(capabilities)
        if (first) {
          const ids = [...new Set([...host.selectedAttachments(), ...list.items.filter(f => !f.committed).map(f => f.id)])].filter(id => list.items.some(f => f.id === id))
          const importIds = host.selectedImports() || list.items.filter(f => f.kind === 'gis').map(f => f.id)
          choose(ids,importIds); first = false; setLoading(false)
        }
      } catch (e) { if (!stopped) { setError(message(e)); setLoading(false) } }
      if (!stopped) timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => { stopped = true; clearTimeout(timer); if (live.current === scope) live.current = '' }
  // The native client ID changes only on conversation switches, not each model round.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api,host,clientId,scope])
  async function refresh() {
    if (!api || !conversationId) return
    const result = await api.list(conversationId)
    if (live.current === scope) setFiles(result.items)
  }
  async function transmit(item: Pending) {
    if (!api || !conversationId) return
    setPending(v => v.map(p => p.id === item.id ? {...p,error:undefined,sending:true} : p))
    try {
      const capabilities = await api.capabilities()
      const ext = item.file.name.split('.').pop()?.toLowerCase() || ''
      if (!capabilities.supported_extensions.includes(ext)) throw Error(ext === 'shp' ? 'Shapefile 请连同 SHX、DBF 等配套文件打包为 ZIP' : '当前连接不支持此文件。文档与参考图需要在 AI 设置中选择官方 DeepSeek 文件模型。')
      const purpose = item.rich && ['pdf','doc','docx','ppt','pptx','png','jpg','jpeg','gif','bmp','webp'].includes(ext) ? 'rich_layout' : 'auto'
      const result = await api.upload({conversation_id:conversationId, client_file_id:item.id, purpose, file:item.file})
      if (live.current !== scope) return
      setFiles(v => [...v.filter(f => f.id !== result.id),result]); setPending(v => v.filter(p => p.id !== item.id))
      choose([...new Set([...selection.current,result.id])], result.kind === 'gis' ? [...new Set([...importSelection.current,result.id])] : importSelection.current)
      await host?.save()
      return result
    } catch (e) { if (live.current === scope) setPending(v => v.map(p => p.id === item.id ? {...p,error:message(e),sending:false} : p)) }
  }
  async function add(input: File[], rich=true) {
    if (!conversationId || !api || loading) { setError('正在恢复附件会话，请稍后再选择文件'); return }
    setError('')
    const incoming = input.map(file => ({id:crypto.randomUUID(),file,sending:true,rich}))
    if (selected.length + pending.length + incoming.length > 20) { setError('每条消息最多引用 20 个文件'); return }
    const bytes = files.filter(f => selected.includes(f.id)).reduce((n,f) => n+f.bytes,0) + pending.reduce((n,f)=>n+f.file.size,0) + input.reduce((n,f)=>n+f.size,0)
    if (bytes > (cap?.max_batch_bytes || 100*1024*1024)) { setError('本次文件合计超过 100 MiB，请分批处理'); return }
    setPending(v => [...v,...incoming])
    // Limit concurrent uploads; every item retains its own idempotency key on retry.
    const queue = [...incoming]
    await Promise.all(Array.from({length:Math.min(3,queue.length)},async()=>{ let next: Pending | undefined; while ((next=queue.shift())) await transmit(next) }))
  }
  async function renew(file: AssistantFile) {
    // Preserve historical references; renewed provider files are a new attachment.
    setError('')
    try {
      const response = await fetch(`${SERVICE_PREFIX}/api/assets/${file.asset_id}/file`, {credentials:'same-origin'})
      if (!response.ok) throw Error(`无法读取原件（${response.status}）`)
      const item: Pending = {id:crypto.randomUUID(),file:new File([await response.blob()],file.filename,{type:file.media_type}),sending:true,rich:file.purpose==='rich_layout'}
      setPending(v=>[...v,item])
      const result = await transmit(item)
      if (result && live.current===scope) choose(selection.current.filter(id=>id!==file.id),importSelection.current.filter(id=>id!==file.id))
    } catch(e) { if(live.current===scope) setError(message(e)) }
  }
  async function remove(file: AssistantFile) {
    try {
      if (!file.committed) await api?.detach(file.id)
      choose(selection.current.filter(id=>id!==file.id),importSelection.current.filter(id=>id!==file.id))
      await refresh(); await host?.save()
    } catch(e) { setError(message(e)) }
  }
  async function operation(file: AssistantFile, action:'retry'|'cancel') {
    try { await api?.[action](file.id); setError(''); await refresh() } catch(e) { setError(message(e)) }
  }
  function toggle(file: AssistantFile) {
    if (selected.includes(file.id)) { choose(selected.filter(id=>id!==file.id),imports); return }
    if (selected.length >=20) { setError('每条消息最多引用 20 个文件'); return }
    choose([...selected,file.id],file.kind==='gis' ? [...new Set([...imports,file.id])] : imports)
  }
  function toggleImport(file: AssistantFile) { choose(selected, imports.includes(file.id) ? imports.filter(id=>id!==file.id) : [...imports,file.id]) }
  async function submit(text: string) {
    if (!host || !conversationId) throw Error('附件会话尚未恢复')
    if (pending.length) throw Error('仍有文件未上传成功，请重试或移除；不会自动忽略')
    const chosen = files.filter(f=>selection.current.includes(f.id))
    if (chosen.some(f=>f.stage!=='ready')) throw Error('请等待所有附件解析完成，或移除失败项后再发送')
    setSending(true); setError('')
    try {
      const result = await host.sendWithAttachments(conversationId,text,chosen,importSelection.current,setProgress)
      await refresh(); return result
    } finally { setSending(false); setProgress('') }
  }
  return { files, selected, imports, pending, cap, error, progress, loading, sending, conversationId,
    chosen:files.filter(f=>selected.includes(f.id)), add,remove,renew,operation,toggle,toggleImport,submit,
    retryUpload:transmit, clearUpload:(id:string)=>setPending(v=>v.filter(p=>p.id!==id)), clearError:()=>setError(''),
    hasDraft: pending.length>0 || files.some(f=>!f.committed),
    blocked: pending.length>0 || files.some(f=>selected.includes(f.id)&&f.stage!=='ready') }
}
