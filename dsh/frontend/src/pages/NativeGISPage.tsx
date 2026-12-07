import { SERVICE_PREFIX, HARNESS_MODE } from '@/api/deployment'
import { connectHarness, type HarnessState } from '@/api/harnessConnection'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate, useParams } from 'react-router-dom'
import { api, apiError } from '@/api/client'
import { authApi } from '@/api/auth'
import type { Asset, LibraryGroup } from '@/api/assets'
import { createNativeGISHost, type SaveState } from '@/api/nativeGISHost'
import { errorMessage, useCurrentUser } from '@/hooks/useAuth'
import NativeAssistant from '@/components/native-assistant/NativeAssistant'
import ModelConnection from '@/components/native-site/ModelConnection'
import LegacyArchive from '@/components/native-site/LegacyArchive'
import SiteDialog from '@/components/native-site/SiteDialog'
import { displayWorkspaceTitle, type WorkspaceSummary } from '@/components/native-site/workspaceTitle'
import '@/components/native-site/native-site.css'
import '@/components/native-site/native-dark.css'
import { downloadWorkspaceFile } from '@/components/workbench/types'
import Workbench from '@/components/workbench/Workbench'

type Workspace = WorkspaceSummary
const label = (item: Workspace | undefined) => displayWorkspaceTitle(item, HARNESS_MODE)
type Material = Asset & { details?: { filename?: string; project_revision?: number; native_material?: boolean; rustgis_native?: boolean } }
type Host = ReturnType<typeof createNativeGISHost>
type Panel = 'projects' | 'save' | 'exports' | 'materials' | 'connection' | 'account' | 'login' | 'rename' | 'archive' | null
const base = '/gis'
const dated = (date: string) => new Date(date).toLocaleString('zh-CN', { hour12: false })

function AssetPreview({ file }: { file: Material }) {
  const [url, setUrl] = useState(''), [failure, setFailure] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    let objectUrl = ''
    void (async () => {
      try {
        const response = await fetch(`${SERVICE_PREFIX}/api/assets/${file.id}/file`, { signal: abort.signal })
        if (!response.ok) throw await apiError(response, '无法预览此文件')
        const blob = await response.blob()
        if (!abort.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) }
      } catch (e) { if (!abort.signal.aborted) setFailure(errorMessage(e)) }
    })()
    return () => { abort.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [file.id])
  if (failure) return <p role="alert">{failure}</p>
  if (!url) return <p role="status">正在读取文件…</p>
  return file.image_format.toLowerCase() === 'pdf'
    ? <iframe title="PDF 预览" src={url} style={{ width: '100%', height: '65vh', border: 0 }}/>
    : <img alt="素材原图" src={url} style={{ width: '100%', maxHeight: '65vh', objectFit: 'contain' }}/>
}

function NativeFrame({ id, register, onState, onAttach, onProjects, onConnection, onBusy, onAppearance, onExport }: { id: string; register: (host: Host | null) => void; onState: (s: SaveState) => void; onAttach: () => void; onProjects: () => void; onConnection: () => void; onBusy: (busy: boolean) => void; onAppearance: (dark: boolean, scale: number) => void; onExport: (id: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [host, setHost] = useState<Host | null>(null), [ready, setReady] = useState(false)
  const cache = useQueryClient()
  const handlers = useRef({ onState, onAttach, onProjects, onAppearance, onExport })
  useEffect(() => { handlers.current = { onState, onAttach, onProjects, onAppearance, onExport } }, [onState, onAttach, onProjects, onAppearance, onExport])
  useEffect(() => {
    if (!frame.current) return
    const controller = createNativeGISHost({ workspace: id, frame: frame.current,
      onState: state => { handlers.current.onState(state); if (['ready', 'saved', 'saving', 'conflict'].includes(state.phase)) setReady(true) },
      onAppearance: (dark, scale) => handlers.current.onAppearance(dark, scale),
      onActivity: () => undefined, onAttach: () => handlers.current.onAttach(), onProjects: () => handlers.current.onProjects(),
      onResult: exportId => { void cache.invalidateQueries({ queryKey: ['native-materials', id] }); if (exportId) handlers.current.onExport(exportId) } })
    setHost(controller); register(controller)
    return () => { controller.dispose(); register(null) }
  }, [id, cache, register])
  return <><iframe ref={frame} className="native-frame" title="经纬知图工作台" src={`${SERVICE_PREFIX}/api${base}/app/?workspace=${id}&agent-host${HARNESS_MODE ? '&harness-host' : ''}&lang=zh&bootstrap=gis-v1`} allow="clipboard-read; clipboard-write; fullscreen"/>{!ready && <div className="native-loading">正在恢复原生工程…</div>}{!HARNESS_MODE && <NativeAssistant host={host} ready={ready} onAttach={onAttach} onConnection={onConnection} onBusy={onBusy}/>}</>
}

export default function NativeGISPage() {
  const { sessionId } = useParams(), navigate = useNavigate(), cache = useQueryClient()
  const { user } = useCurrentUser()
  const [appearance, setAppearance] = useState({ dark: false, scale: 1 })
  const onAppearance = useCallback((dark: boolean, scale: number) => flushSync(() => setAppearance(old => old.dark === dark && old.scale === scale ? old : { dark, scale })), [])
  const host = useRef<Host | null>(null), initialized = useRef(false)
  const [workbenchHost,setWorkbenchHost] = useState<Host|null>(null)
  const register = useCallback((value: Host | null) => { host.current = value; setWorkbenchHost(value) }, [])
  const [panel, setPanel] = useState<Panel>(null), [account, setAccount] = useState(false)
  const [error, setError] = useState(''), [working, setWorking] = useState(false), [busy, setBusy] = useState(false)
  const [save, setSave] = useState<SaveState>({ phase: 'loading', message: '正在恢复工程…' })
  const [harnessState, setHarnessState] = useState<HarnessState>({ phase: 'idle', message: '' })
  const harness = useRef<ReturnType<typeof connectHarness> | null>(null)
  useEffect(() => {
    if (!HARNESS_MODE || !workbenchHost) return
    let refreshName = true
    const connection = connectHarness(workbenchHost, next => {
      setHarnessState(next)
      setBusy(['running', 'binding', 'reconnecting', 'lost'].includes(next.phase))
      if (next.phase === 'binding' || next.phase === 'idle') refreshName = true
      if (next.phase === 'bound' && refreshName) {
        refreshName = false
        void cache.invalidateQueries({ queryKey: ['native-gis', workbenchHost.workspace] })
        void cache.invalidateQueries({ queryKey: ['native-gis-list'] })
      }
    })
    harness.current = connection
    return () => { connection.dispose(); if (harness.current === connection) harness.current = null }
  }, [workbenchHost, cache])
  const [expired, setExpired] = useState(false), [password, setPassword] = useState('')
  const [workspaceLimit, setWorkspaceLimit] = useState(50)
  const [query, setQuery] = useState(''), [name, setName] = useState('')
  const [materialTab, setMaterialTab] = useState('current')
  const projectInput = useRef<HTMLInputElement>(null), materialInput = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<Material | null>(null)
  const [latestExport, setLatestExport] = useState<string | null>(null)
  const workspaces = useQuery({ queryKey: ['native-gis-list', workspaceLimit], queryFn: () => api.get<Workspace[]>(base + `/workspaces?limit=${workspaceLimit}`), enabled: !expired, retry: false })
  const workspace = useQuery({ queryKey: ['native-gis', sessionId], queryFn: () => api.get<Workspace>(`${base}/workspaces/${sessionId}`), enabled: !!sessionId && !expired, retry: false })
  const status = useQuery({ queryKey: ['native-gis-status'], queryFn: () => api.get<{ host_ready: boolean; harness_ready?: boolean }>(base + '/status'), retry: false, enabled: !expired })
  const materials = useQuery({ queryKey: ['native-materials', sessionId], queryFn: () => api.get<Material[]>(`${base}/workspaces/${sessionId}/materials`), enabled: !!sessionId && !expired && (panel === 'materials' || panel === 'exports'), retry: false })
  const legacy = useQuery({ queryKey: ['native-legacy-assets'], queryFn: () => api.get<LibraryGroup[]>('/assets/library?limit=100'), enabled: panel === 'materials' && materialTab === 'legacy' && !expired, retry: false })
  useEffect(() => { const expire = () => setExpired(true); window.addEventListener('native-auth-expired', expire); return () => window.removeEventListener('native-auth-expired', expire) }, [])
  useEffect(() => { if (initialized.current || sessionId || !workspaces.data) return; initialized.current = true; const chat = HARNESS_MODE ? new URLSearchParams(location.search).get('dsh_session') : null
    const recent = workspaces.data.find(w => chat && w.dsh_session_id === chat) || workspaces.data[0]
    if (recent) navigate(`/workspace/${recent.id}`, { replace: true }); else setPanel('projects') }, [sessionId, workspaces.data, navigate])
  useEffect(() => { setLatestExport(null); setPreview(null); setBusy(false); setSave({ phase: 'loading', message: '正在恢复工程…' }); setError('') }, [sessionId])
  useEffect(() => { if (!account) return; const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setAccount(false) }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close) }, [account])
  async function run(operation: () => Promise<void>) { setWorking(true); setError(''); try { await operation() } catch (e) { setError(errorMessage(e)) } finally { setWorking(false) } }
  const show = (p: Panel) => { if (HARNESS_MODE && p === 'connection') { void host.current?.openAssistant(); return }; setError(''); setAccount(false); setPanel(p); if (p === 'account' && !expired) void authApi.me().then(value => cache.setQueryData(['auth', 'me'], value)).catch(e => setError(errorMessage(e))) }
  async function prepareLeave() { await host.current?.flushBeforeLeave(); await harness.current?.release() }
  async function leave(next: string) { if (busy) throw new Error('请先停止当前 AI 任务，再切换工程或退出'); await prepareLeave(); navigate(next); setPanel(null) }
  async function saveCopy(text: string, title: string) {
    const record = await api.post<Workspace>(base + '/workspaces')
    await api.patch(`${base}/workspaces/${record.id}`, { title })
    const archive = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
    const response = await fetch(`${SERVICE_PREFIX}/api${base}/workspaces/${record.id}/project/archive`, { method: 'PUT', body: archive, headers: { 'Content-Type': 'application/gzip', 'X-Base-Revision': '0', 'X-Project-Warnings': '[]' } })
    if (!response.ok) throw await apiError(response, '工程副本保存失败')
    await cache.invalidateQueries({ queryKey: ['native-gis-list'] }); return record
  }
  async function create() { if (busy) throw new Error('请先停止 AI 任务'); await prepareLeave(); const next = await api.post<Workspace>(base + '/workspaces'); await cache.invalidateQueries({ queryKey: ['native-gis-list'] }); navigate(`/workspace/${next.id}`); setPanel(null) }
  async function importProject(file: File) { if (busy) throw new Error('请先停止 AI 任务'); if (file.size > 256 * 1024 * 1024) throw new Error('工程超过 256 MiB'); await prepareLeave(); const next = await saveCopy(await file.text(), file.name.replace(/\.rgis$/i, '').slice(0, 80) || '导入工程'); navigate(`/workspace/${next.id}`); setPanel(null) }
  async function upload(file: File) { if (!sessionId) throw new Error('请先打开工程'); const form = new FormData(); form.append('file', file); const response = await fetch(`${SERVICE_PREFIX}/api${base}/workspaces/${sessionId}/materials`, { method: 'POST', body: form }); if (!response.ok) throw await apiError(response, '上传失败'); await cache.invalidateQueries({ queryKey: ['native-materials', sessionId] }) }
  async function addToMap(asset: Material) { if (busy) throw new Error('请先停止 AI 任务'); const response = await fetch(`${SERVICE_PREFIX}/api/assets/${asset.id}/file`); if (!response.ok) throw await apiError(response, '读取素材失败'); const bytes = new Uint8Array(await response.arrayBuffer()); if (bytes.length > 20 * 1024 * 1024) throw new Error('素材超过 20 MiB，请使用原生添加数据'); await host.current?.importMaterial(asset.details?.filename || `material.${asset.image_format}`, Array.from(bytes)); setPanel(null) }
  const files = panel === 'exports' ? materials.data?.filter(a => a.kind === 'export') : materialTab === 'legacy' ? legacy.data?.flatMap(g => g.assets).filter(a => { const d = (a as Material).details; return !d?.rustgis_native && !d?.native_material }) : materials.data?.filter(a => materialTab === 'data' ? a.kind === 'dataset' : a.kind !== 'export')
  const engineReady = status.data?.host_ready && (!HARNESS_MODE || status.data?.harness_ready)
  const failure = ['error', 'conflict'].includes(save.phase)
  const close = () => { setPanel(null); setPassword(''); setError('') }
  return <><main inert={HARNESS_MODE && ['binding', 'running', 'reconnecting', 'lost'].includes(harnessState.phase)} className="native-site" data-native-theme={appearance.dark ? 'dark' : 'light'} style={{ '--native-title-height': `${34 * appearance.scale}px`, '--native-brand-width': `${280 * appearance.scale}px` } as CSSProperties}>
    {sessionId && workspace.data && engineReady ? <NativeFrame key={`frame-${sessionId}`} id={sessionId} register={register} onState={setSave} onAttach={() => { setMaterialTab('current'); show('materials') }} onProjects={() => show('projects')} onConnection={() => show('connection')} onBusy={setBusy} onAppearance={onAppearance} onExport={setLatestExport}/> : <div className="native-start"><h1>经纬知图</h1><p>{status.isError || workspace.isError ? errorMessage(status.error || workspace.error) : status.data && !engineReady ? HARNESS_MODE ? '后端尚未安装匹配的 Harness 引擎，请更新后端并完成原生构建' : '原生组件尚未就绪，请联系管理员' : sessionId ? '正在打开工程…' : '打开已有工程，或从一张空白地图开始。'}</p><button className="primary" disabled={working} onClick={() => show('projects')}>我的工程</button></div>}
    <header className="native-titlebar"><button className="project-name" title="打开我的工程" onClick={() => show('projects')}>{label(workspace.data)} ⌄</button>{sessionId && <button className={`save-state${failure ? ' warning' : ''}`} title={save.message} onClick={() => show('save')}>{expired ? '● 登录过期' : failure ? '● 未同步' : save.phase === 'saved' ? '● 已保存' : save.message}</button>}<nav className="title-actions" aria-label="工程与账号"><button className="command-search" onClick={() => void run(async () => { await host.current?.commandSearch() })}>⌕ 命令搜索 <small>⌘K</small></button><button onClick={() => show('exports')} disabled={!sessionId}>导出记录</button><button onClick={() => show('materials')} disabled={!sessionId}>素材</button><button onClick={() => void run(async () => { await host.current?.openAssistant() })} disabled={!sessionId}>AI 助手</button><button className="avatar" aria-label="账号菜单" aria-expanded={account} onClick={() => setAccount(!account)}>{user?.username.slice(0, 1).toUpperCase()}</button></nav></header>
    {sessionId && <Workbench key={`workbench-${sessionId}`} dark={appearance.dark} host={workbenchHost?.workspace === sessionId ? workbenchHost : null} ready={workbenchHost?.workspace === sessionId && save.phase!=='loading'} title={label(workspace.data)} saved={expired?'登录过期':failure?'未同步':save.phase==='saved'?'● 已保存':save.message} onProjects={()=>show('projects')} projectActions={{ current: sessionId, busy: busy || working || expired,
      recent: (workspaces.data || []).map(w => ({ id: w.id, title: label(w), detail: HARNESS_MODE ? dated(w.updated_at) + ' · 版本 ' + (w.project_revision || 0) + ' · ' + w.id.slice(0, 8) : undefined })),
      onSwitch: id => void run(() => leave(`/workspace/${id}`)), onNew: () => void run(create),
      onImport: () => projectInput.current?.click(), onRename: () => { setName(label(workspace.data)); show('rename') }
    }} onSave={()=>show('save')} onMaterials={()=>show('materials')} onExports={()=>show('exports')} onAccount={()=>setAccount(!account)} onConnection={()=>show('connection')}/>}
    {latestExport && <div className="native-export-ready" role="status"><span>图稿已导出并保存</span><button disabled={working} onClick={() => void run(async () => {
      const items = await api.get<Material[]>(`${base}/workspaces/${sessionId}/materials`)
      const file = items.find(item => item.id === latestExport)
      if (!file) throw new Error('未找到该导出文件，请打开导出记录刷新查看')
      setPreview(file)
    })}>查看刚导出的图</button><button onClick={() => show('exports')}>全部导出记录</button><button aria-label="关闭导出提示" onClick={() => setLatestExport(null)}>×</button></div>}
    {account && <div className="native-account"><strong>{user?.username}</strong><button onClick={() => show('account')}>账号与额度</button><button onClick={() => show('connection')}>AI 连接与模型</button><button onClick={() => show('archive')}>旧版对话归档</button>{user?.is_admin && <button onClick={() => void run(async () => { await leave('/admin') })}>用户与权限管理</button>}<hr/><button disabled={working} onClick={() => void run(async () => { if (busy) throw new Error('请先停止 AI 任务'); await prepareLeave(); await authApi.logout(); cache.clear(); navigate('/auth', { replace: true }) })}>保存并退出登录</button></div>}
    {expired && <section className="auth-expired" role="alert"><div><strong>登录已过期，工程和草稿仍在。</strong><p>当前地图保持打开，未同步修改保留在本机。重新登录原账号后继续保存，不会清空对话。</p></div><button onClick={() => show('login')}>重新登录</button></section>}
    {!panel && error && <div className="native-error site-warning" role="alert">{error}<button onClick={() => setError('')}>关闭</button></div>}
    <input hidden ref={projectInput} type="file" accept=".rgis" aria-label="打开本机工程备份" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => importProject(f)) }}/>
    <input hidden ref={materialInput} type="file" accept=".png,.jpg,.jpeg,.webp,.geojson,.json,.csv,.zip,.gpkg,.tif,.tiff" aria-label="上传工程素材" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => upload(f)) }}/>
    {panel === 'connection' && <ModelConnection busy={busy} onClose={close} onSaved={async model => { if (!host.current) return; const snapshot = await host.current.assistantSnapshot(); await host.current.assistantAction({ action: 'model', model, generation: snapshot.generation }) }}/ >}
    {panel && panel !== 'connection' && <SiteDialog title={{ projects: '我的工程', save: '工程保存', exports: '导出记录', materials: '素材', account: '账号与额度', login: '重新登录', rename: '重命名工程', archive: '旧版对话归档' }[panel]} onClose={close} wide={['projects', 'materials', 'exports', 'archive'].includes(panel)}>
      {error && <p className="site-warning" role="alert">{error}</p>}
      {panel === 'projects' && <><div className="site-row"><input aria-label="搜索工程" placeholder="搜索工程名称" value={query} onChange={e => setQuery(e.target.value)}/><button className="primary" disabled={working || busy} onClick={() => void run(create)}>新建工程</button><button className="outline" disabled={working || busy} onClick={() => projectInput.current?.click()}>打开本机 .rgis</button></div><div className="project-list">{workspaces.data?.filter(w => label(w).includes(query)).map(w => <div className="project-row" key={w.id}><button className="project-open" disabled={working} onClick={() => void run(() => leave(`/workspace/${w.id}`))}><strong>{label(w)}{w.id === sessionId ? ' · 当前' : ''}</strong><small>{dated(w.updated_at)} · 版本 {w.project_revision || 0}</small></button>{w.id === sessionId && <button onClick={() => { setName(label(w)); show('rename') }}>重命名</button>}</div>)}{workspaces.data?.length === 0 && <div className="site-empty">还没有工程。新建地图或导入本机备份开始。</div>}{workspaces.data?.length === workspaceLimit && workspaceLimit < 500 && <button onClick={() => setWorkspaceLimit(Math.min(500, workspaceLimit + 50))}>加载更早的工程</button>}</div><p className="site-help">切换前保存当前工程；对话跟随各自工程，不会重跑旧操作。原生“工程”菜单中的工具仍可使用。</p></>}
      {panel === 'rename' && <form onSubmit={e => { e.preventDefault(); void run(async () => { await host.current?.renameProject(name); await api.patch(`${base}/workspaces/${sessionId}`, { title: name }); await cache.invalidateQueries({ queryKey: ['native-gis'] }); await cache.invalidateQueries({ queryKey: ['native-gis-list'] }); show('projects') }) }}><label>工程名称<input required maxLength={80} value={name} onChange={e => setName(e.target.value)}/></label><div className="site-actions"><button className="primary" disabled={working}>保存名称</button></div></form>}
      {panel === 'save' && <><p role="status">{save.message}</p>{save.warnings?.map((w, i) => <p className="site-warning" key={i}>{w}</p>)}<div className="site-actions"><button className="primary" disabled={working || expired} onClick={() => void run(async () => { await host.current?.save() })}>立即保存 / 重试</button><button className="outline" onClick={() => void run(async () => { await host.current?.downloadProject() })}>下载工程备份</button></div>{save.phase === 'conflict' && <><p className="site-help">云端已有更新。另存副本会保留本机修改和原工程两个版本，不覆盖任何一方。</p><button disabled={working || busy || expired} onClick={() => void run(async () => { const snapshot = await host.current!.snapshot(); const next = await saveCopy(snapshot.text, `${label(workspace.data)} 副本`.slice(0, 80)); navigate(`/workspace/${next.id}`); setPanel(null) })}>将本机工程另存副本</button></>}</>}
      {(panel === 'exports' || panel === 'materials') && <>{panel === 'materials' ? <><div className="site-tabs">{[['current', '当前工程'], ['data', '源 GIS 数据'], ['legacy', '旧版素材']].map(([id, title]) => <button key={id} className={materialTab === id ? 'selected' : ''} onClick={() => setMaterialTab(id)}>{title}</button>)}</div><div className="site-row"><p className="site-help grow">参考图片可预览与下载；空间数据可添加到当前地图，源文件保持不变。</p><button className="outline" disabled={working || expired} onClick={() => materialInput.current?.click()}>上传素材</button></div></> : <><button className="outline" disabled={materials.isFetching} onClick={() => void materials.refetch()}>刷新导出记录</button>{save.warnings?.map((warning,i)=><p className="site-warning" key={i}>{warning}</p>)}<p className="site-help">保留导出时的文件与工程版本。图稿修改后需要重新导出，旧文件不会自动变成新版本。</p><div className="site-row">{[['layout', 'png', '布局 PNG'], ['layout', 'pdf', '布局 PDF'], ['map', 'png', '地图 PNG']].map(([target, format, title]) => <button key={title} className="outline" disabled={working || busy || expired} onClick={() => void run(async () => { await host.current?.exportFigure(target, format) })}>导出{title}</button>)}</div></>}
        {(materials.isError || legacy.isError) && <p className="site-warning">{errorMessage(materials.error || legacy.error)}</p>}
        <div className="material-grid">{files?.map(a => { const file = a as Material; return <article className="material-card" key={a.id}><div className="thumb">{['png', 'jpg', 'jpeg', 'webp'].includes(a.image_format.toLowerCase()) ? <img src={`${SERVICE_PREFIX}/api/assets/${a.id}/thumbnail?size=160`} alt="素材缩略图"/> : a.image_format.toUpperCase()}</div><div className="caption"><strong>{file.details?.filename || `${a.kind}.${a.image_format}`}</strong><small>{a.width} × {a.height} px · {(a.size_bytes / 1_000_000).toFixed(2)} MB</small><small>{dated(a.created_at)}{typeof file.details?.project_revision === 'number' ? ` · 工程版本 ${file.details.project_revision}` : ''}</small><a href={`${SERVICE_PREFIX}/api/assets/${a.id}/file`} download onClick={e => { e.preventDefault(); void run(() => downloadWorkspaceFile(e.currentTarget.href, file.details?.filename || `图稿.${a.image_format}`)) }}>下载</a>{['png', 'jpg', 'jpeg', 'webp', 'pdf'].includes(a.image_format.toLowerCase()) && <button onClick={() => setPreview(file)}>打开预览</button>}{a.kind === 'dataset' && file.details?.native_material && <button disabled={working || busy} onClick={() => void run(() => addToMap(file))}>添加到地图</button>}</div></article> })}</div>{files?.length === 0 && <div className="site-empty">{panel === 'exports' ? '还没有导出文件。可使用原生“发布”、上方导出按钮，或告诉 AI 助手导出要求。' : '这里还没有素材。'}</div>}</>}
      {panel === 'account' && <><div className="site-summary"><strong>{user?.username}</strong><p>账号状态：{user?.status === 'approved' ? '已通过审核' : user?.status}</p><p>平台输入额度：{user?.agent_input_used} / {user?.agent_input_limit}</p><p>平台输出额度：{user?.agent_output_used} / {user?.agent_output_limit}</p><p className="site-help">个人 API 请求由你的服务商计费，不消耗平台模型额度。</p></div><button className="outline" onClick={() => show('connection')}>AI 连接与模型</button></>}
      {panel === 'login' && <form onSubmit={e => { e.preventDefault(); void run(async () => { const result = await authApi.login({ username: user!.username, password }); if (result.id !== user?.id) { await authApi.logout(); throw new Error('账号不一致，尚未同步任何工程。请使用原账号登录。') } cache.setQueryData(['auth', 'me'], result); setPassword(''); setExpired(false); await host.current?.resumeAuth(); await harness.current?.resumeAuth(); close() }) }}><p className="site-help">使用原账号恢复连接，当前工作区保持打开。</p><div className="site-form"><label>账号<input value={user?.username || ''} readOnly autoComplete="username"/></label><label>密码<input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)}/></label></div><button className="primary" disabled={working}>重新登录并继续保存</button></form>}
      {panel === 'archive' && <LegacyArchive enabled={!expired} />}
    </SiteDialog>}
    {preview && <SiteDialog title={preview.details?.filename || '素材预览'} onClose={() => setPreview(null)} wide><AssetPreview key={preview.id} file={preview}/></SiteDialog>}
  </main>{HARNESS_MODE && ['binding', 'running', 'reconnecting', 'lost'].includes(harnessState.phase) && <div role="status" className="harness-blocker"><div><strong>{harnessState.phase === 'running' ? 'DSH 正在操作工程' : harnessState.phase === 'reconnecting' ? '正在恢复工程连接' : harnessState.phase === 'binding' ? '正在连接工程' : '暂时无法确认执行结果'}</strong><p>{harnessState.message}</p><small>{harnessState.phase === 'running' ? '可在 DSH 停止任务。尚未提交的结果不会保存；引擎当前操作可能需要等待结束。' : harnessState.phase === 'reconnecting' ? '连接恢复后会自动继续，无需重启或重新绑定。' : harnessState.phase === 'binding' ? '工程就绪后自动连接当前 DSH 会话，无需点击绑定。' : '请先点上方“重试核对”。只有明确放弃未保存修改时才使用云端版本。'}</small>{harnessState.phase === 'lost' && <button onClick={() => void host.current?.downloadProject()}>下载当前工程备份</button>}</div></div>}</>
}
