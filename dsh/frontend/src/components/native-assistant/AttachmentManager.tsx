import { SERVICE_PREFIX } from '@/api/deployment'
import { useEffect, useRef } from 'react'
import type { AssistantFile } from '@/api/assistantFiles'
import { fileStage, useAssistantAttachments } from './useAssistantAttachments'
import { Icon } from './Icon'
export type AttachmentController = ReturnType<typeof useAssistantAttachments>
const size = (bytes:number) => bytes < 1024*1024 ? `${Math.ceil(bytes/1024)} KB` : `${(bytes/1024/1024).toFixed(1)} MB`
export function AttachmentTray({ controller:a, onOpen, locked }: {controller:AttachmentController;onOpen:()=>void;locked:boolean}) {
  if (!a.chosen.length && !a.pending.length) return null
  return <div className="attachment-tray" aria-label="本条消息的附件">
    {a.chosen.slice(0,3).map(f=><div className="attachment-chip" data-stage={f.stage} key={f.id}>
      <button onClick={onOpen} title={`${f.filename} · ${fileStage[f.stage]}`}><Icon name="file"/><span className="attachment-filename">{f.filename}</span><small>{fileStage[f.stage]}</small></button>
      <button aria-label={`移除 ${f.filename}`} title={f.committed?'不再随下一条消息引用，历史记录保留':'移除草稿附件'} disabled={locked} onClick={()=>void a.remove(f)}>×</button>
    </div>)}
    {a.pending.slice(0,2).map(p=><button className="attachment-local" key={p.id} onClick={onOpen}><Icon name="file"/><span>{p.file.name}</span><small>{p.error?'上传未完成':'正在上传'}</small></button>)}
    <button className="attachment-manage" onClick={onOpen}>管理附件 · {a.chosen.length+a.pending.length} 项{a.chosen.some(f=>a.imports.includes(f.id)&&f.kind==='gis')?' · 发送时导入地图':''}</button>
  </div>
}
function Summary({file}:{file:AssistantFile}) {
  const summary = file.summary as (AssistantFile['summary'] & {layers?:{name:string;feature_count:number;crs:string|null;fields:string[];invalid_geometry_count:number;empty_geometry_count:number}[]})
  return <><p>{summary?.text}</p>{summary?.truncated && <p>摘要已截短；完整原件可下载，不能据此声称已分析全部内容。</p>}
    {!!summary?.layers?.length && <div className="attachment-table"><table><thead><tr><th>图层</th><th>要素</th><th>源坐标系</th></tr></thead><tbody>{summary.layers.map((l,i)=><tr key={i}><td>{l.name}</td><td>{l.feature_count}</td><td>{l.crs||'未指定'}</td></tr>)}</tbody></table></div>}
    {summary?.fields && <p>字段：{summary.fields.join('、')}</p>}
    {file.warnings.map((w,i)=><p className="attachment-warning" key={i}>{w}</p>)}</>
}
export function AttachmentManager({controller:a,onClose,onAdd,onMaterials,onSettings,locked,rich,setRich}:{
  controller:AttachmentController;onClose:()=>void;onAdd:()=>void;onMaterials:()=>void;onSettings?:()=>void;locked:boolean;rich:boolean;setRich:(v:boolean)=>void
}) {
  const ref=useRef<HTMLDivElement>(null)
  useEffect(()=>{const before=document.activeElement as HTMLElement;ref.current?.querySelector<HTMLButtonElement>('button')?.focus();return()=>before?.focus()},[])
  return <div className="modal attachment-modal" role="dialog" aria-modal="true" aria-labelledby="attachment-heading" onPointerDown={e=>{if(e.target===e.currentTarget)onClose()}} onKeyDown={e=>{
    if(e.key==='Escape')onClose()
    if(e.key==='Tab'){const items=Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),a[href],summary')||[]);const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}
  }}><div className="modal-card" ref={ref}>
    <div className="modal-head"><h2 id="attachment-heading">当前对话的附件</h2><button aria-label="关闭附件管理" onClick={onClose}><Icon name="close"/></button></div>
    <div className="attachment-actions"><button className="primary" disabled={locked||a.loading} onClick={onAdd}>选择文件 · 可多选</button><button onClick={()=>{onClose();onMaterials()}}>工程素材</button><button onClick={()=>{onClose();onSettings?.()}}>AI 连接设置</button></div>
    <label className="attachment-option"><input type="checkbox" checked={rich} onChange={e=>setRich(e.target.checked)}/>新上传的文档保留插图（图文解析）</label>
    <p className="attachment-help">选择要随消息引用的文件。GIS 数据可导入当前地图；解析不会改写源文件。单项 20 MiB，每条消息最多 20 项、合计 100 MiB。</p>
    {!a.cap?.provider_documents_enabled&&<p className="attachment-help">当前可解析 GIS 与文本；PDF、Office、参考图需在 AI 设置中启用官方 DeepSeek 文件连接。</p>}
    {a.error&&<p className="attachment-warning" role="alert">{a.error}</p>}
    <div className="attachment-list">
      {a.pending.map(p=><article key={p.id}><strong>{p.file.name}</strong><small>{size(p.file.size)} · {p.sending?'正在上传':'上传未完成'}</small>{p.error&&<p role="alert">{p.error}</p>}<div className="attachment-actions"><button disabled={p.sending||locked} onClick={()=>void a.retryUpload(p)}>重试上传</button><button disabled={p.sending||locked} onClick={()=>a.clearUpload(p.id)}>移除</button></div></article>)}
      {a.files.map(f=><article key={f.id} data-testid="attachment-item"><div className="attachment-heading"><label><input type="checkbox" checked={a.selected.includes(f.id)} disabled={locked} onChange={()=>a.toggle(f)}/><strong>{f.filename}</strong></label><span data-stage={f.stage}>{fileStage[f.stage]}</span></div><small>{size(f.bytes)}{f.committed?' · 已引用，历史原件保留':''}</small>
        {f.error&&<p className="attachment-warning" role="alert">{f.error.message}</p>}
        {(f.kind==='gis'||f.kind==='table')&&a.selected.includes(f.id)&&<label className="attachment-option"><input type="checkbox" disabled={locked||f.stage!=='ready'} checked={a.imports.includes(f.id)} onChange={()=>a.toggleImport(f)}/>发送时添加到地图或属性表，已导入的不重复添加</label>}
        {f.kind==='table'&&<p className="attachment-help">CSV 点位需要正确的坐标字段和源坐标系；不能把普通数值列当作经纬度。</p>}
        {f.summary&&<details><summary>解析结果与提示</summary><Summary file={f}/></details>}
        <div className="attachment-actions"><a href={`${SERVICE_PREFIX}/api/assets/${f.asset_id}/file?download=true`} target="_blank" rel="noreferrer">下载原件</a>
          {['queued','parsing'].includes(f.stage)&&<button disabled={locked} onClick={()=>void a.operation(f,'cancel')}>取消解析</button>}
          {f.committed&&(/\.(pdf|docx?|pptx?|xlsx?|png|jpe?g|webp|gif|bmp)$/i.test(f.filename))&&<button disabled={locked} title="引用过期或切换模型连接后，从原件重新解析；历史引用保留" onClick={()=>void a.renew(f)}>更新文档引用</button>}
          {['failed','cancelled'].includes(f.stage)&&!f.committed&&<button disabled={locked||f.error?.code==='provider_unknown'} onClick={()=>void a.operation(f,'retry')}>重新解析</button>}
          <button disabled={locked} onClick={()=>void a.remove(f)}>{f.committed?'停止引用':'移除'}</button></div>
      </article>)}
      {!a.files.length&&!a.pending.length&&<p>还没有附件。选择文件，或直接拖入聊天输入框。</p>}
    </div><div className="attachment-actions"><button onClick={onClose}>返回对话</button></div>
  </div></div>
}
