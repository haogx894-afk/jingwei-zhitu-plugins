import { fetchBounded } from './harnessNetwork'
import { harnessSnapshot } from './harnessSnapshot'
import { SERVICE_PREFIX, HARNESS_MODE, deploymentHeaders } from '@/api/deployment'
import { newAttachmentContext, restoreAttachmentContext, changeAttachmentConversation, projectObjects } from './attachmentContext'
import { createAssistantFilesApi, AssistantFilesApiError, type AssistantFile } from './assistantFiles'

/** Native-engine RPC, durable project saving and host tools behind one workspace interface. */
export type SaveState = { phase: 'loading' | 'ready' | 'saving' | 'saved' | 'error' | 'conflict'; message: string; warnings?: string[] }
type Snapshot = { text: string; warnings: string[] }
type Draft = Snapshot & { base_revision: number }
type HostOptions = { workspace: string; frame: HTMLIFrameElement; onState: (s: SaveState) => void; onResult: (exportId?: string) => void; onActivity: (s: string) => void; onAttach?: () => void; onProjects?: () => void; onAppearance?: (dark: boolean, scale: number) => void }

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: deploymentHeaders(init?.headers), cache: 'no-store' })
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('native-auth-expired'))
    const data = await response.json().catch(() => ({}))
    const error = new Error(typeof data.detail === 'string' ? data.detail : `请求失败（${response.status}）`)
    Object.assign(error, { status: response.status }); throw error
  }
  return response.json()
}
const json = (value: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })

function warningHeader(warnings: string[]) {
  const kept: string[] = []
  for (const warning of warnings) {
    if (kept.length >= 95 || encodeURIComponent(JSON.stringify([...kept, warning])).length > 5500) {
      kept.push('另有提示未放入保存回执，请查看当前布局与执行详情。'); break
    }
    kept.push(warning)
  }
  return encodeURIComponent(JSON.stringify(kept))
}

async function draftStore(workspace: string, value?: Draft | null): Promise<Draft | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open('native-gis-drafts', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('drafts')
    opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('drafts')
      const operation = value === undefined ? store.get(workspace) : value === null ? store.delete(workspace) : store.put(value, workspace)
      tx.oncomplete = () => resolve(value === undefined ? operation.result : undefined)
      tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export function createNativeGISHost(options: HostOptions) {
  const { workspace, frame, onState, onResult, onActivity } = options
  const base = `${SERVICE_PREFIX}/api/gis/workspaces/${workspace}`
  const tabId = sessionStorage.getItem('native-gis-tab-id') || crypto.randomUUID()
  sessionStorage.setItem('native-gis-tab-id', tabId)
  const draftKey = `${workspace}.${tabId}`
  let attachmentContext = newAttachmentContext(workspace)
  const attachmentApi = createAssistantFilesApi(workspace)
  const wrapSnapshot = (snapshot: Snapshot): Snapshot => ({ ...snapshot, text: JSON.stringify({ ...JSON.parse(snapshot.text), _host_attachments: attachmentContext }) })
  let pendingMessage: { key: string; body: Parameters<typeof attachmentApi.send>[0] } | null = null
  let disposed = false, initialized = false, saving = false, queued = false, conflict = false, dirty = true
  let savePaused = false
  let authPaused = false
  const pauseAuth = () => { authPaused = true }
  window.addEventListener('native-auth-expired', pauseAuth)
  let assistantSaveState: string | undefined
  let nativeTurn = '', nativeHeartbeatAt = 0, nativeReportedBusy: boolean | undefined
  let changes = 0
  let revision = 0, lastText = '', localText = '', timer: ReturnType<typeof setInterval> | undefined
  let initializing: Promise<void> | undefined
  const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  let exportSlot: { id: string; resolve: (v: File) => void; reject: (e: Error) => void } | null = null
  let activeTool = false
  let harnessExecuting = false, executionEpoch = 0
  let harnessAbort: AbortController | undefined
  let harnessRecovery: (() => Promise<unknown>) | undefined
  const toolResults = new Map<string, Promise<unknown>>()
  const post = (data: object) => { if (!disposed) frame.contentWindow?.postMessage(data, location.origin) }
  const state = (phase: SaveState['phase'], message: string, warnings?: string[]) => { if (!disposed) onState({ phase, message, warnings }) }
  function rpc(command: string, params = {}): Promise<any> {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      // Rendering/analysis may legitimately outlast a UI observation. Stay below
      // the DSH job's 120s lifetime so failure can still reconcile and roll back.
      const execution = ['ui.hostHarnessCommand', 'ui.exportLayout', 'ui.exportMap'].includes(command)
      const timeout = setTimeout(() => {
        pending.delete(id)
        reject(Object.assign(new Error(execution
          ? '引擎任务等待超时，正在核对结果；请保留页面，不要重复执行'
          : '读取引擎状态超时，请保留当前页面重试'), { code: 'NATIVE_RPC_TIMEOUT', command }))
      }, execution ? 90000 : 30000)
      pending.set(id, { resolve, reject, timer: timeout }); post({ rustgis: 'run', id, command, params })
    })
  }
  async function save() {
    if (!initialized || disposed || conflict || savePaused) return
    if (saving) { queued = true; return }
    saving = true
    const observedChanges = changes
    let draftSaved = false
    try {
      const snapshot: Snapshot = wrapSnapshot(await rpc('ui.hostSnapshot'))
      localText = snapshot.text
      if (snapshot.text === lastText) { dirty = changes !== observedChanges; if (dirty) queued = true; state('saved', `工程已自动保存 · 版本 ${revision}`, snapshot.warnings); return }
      dirty = true; state('saving', '正在自动保存工程…')
      // Commit the local recovery copy before sending the server write.
      await draftStore(draftKey, { ...snapshot, base_revision: revision })
      draftSaved = true
      if (authPaused) { state('error', '登录已过期，未同步工程已保留在本机'); return }
      const bytes = new Blob([snapshot.text], { type: 'application/json' })
      if (bytes.size > 256 * 1024 * 1024) throw new Error('工程超过 256 MiB 保存预算；修改仅保留本机，云端未更新，请下载工程备份')
      const archive = await new Response(bytes.stream().pipeThrough(new CompressionStream('gzip'))).blob()
      if (archive.size > 32 * 1024 * 1024) throw new Error('压缩工程超过 32 MiB 传输预算；修改仅保留本机，请下载工程备份')
      const result = await request(base + '/project/archive', { method: 'PUT', body: archive,
        headers: { 'Content-Type': 'application/gzip', 'X-Base-Revision': String(revision), 'X-Project-Warnings': warningHeader(snapshot.warnings) } })
      revision = result.project_revision; lastText = snapshot.text; dirty = changes !== observedChanges; if (dirty) queued = true
      await draftStore(draftKey, null)
      state('saved', `工程已自动保存 · 版本 ${revision}`, snapshot.warnings)
    } catch (error) {
      conflict = (error as { status?: number }).status === 409
      dirty = true
      const message = draftSaved && error instanceof TypeError
        ? '网络连接失败，未同步修改已保留在本机；联网后自动重试'
        : `${(error as Error).message}${draftSaved ? '；未同步修改保留在本机，其他浏览器仍会打开云端旧版本' : ''}`
      state(conflict ? 'conflict' : 'error', message)
    } finally {
      saving = false
      if (queued) { queued = false; void save() }
    }
  }
  async function initialize() {
    try {
      const saved = await request(base + '/project')
      const draft = await draftStore(draftKey)
      attachmentContext = restoreAttachmentContext(draft?.text || saved.text || '{}', workspace)
      revision = saved.revision; lastText = saved.text ?? ''
      if (draft && draft.text !== lastText) {
        localText = draft.text
        await rpc('ui.hostRestore', { text: draft.text })
        if (draft.base_revision !== revision) {
          conflict = true
          state('conflict', '发现未同步的本机工程，但云端已有更新。请下载本机副本后，选择是否载入云端版本。')
        }
      } else if (saved.text) {
        await rpc('ui.hostRestore', { text: saved.text })
        // Native import advances geometry cache counters; reopening alone is not an edit.
        lastText = wrapSnapshot(await rpc('ui.hostSnapshot')).text
      } else {
        await rpc('ui.hostNewProject', { name: '未命名工程' })
      }
      initialized = true
      if (!conflict) { state('ready', saved.text ? '工程已恢复' : '工作台已就绪'); await save() }
      timer = setInterval(() => { if (dirty) void save() }, 5000)
    } catch (error) { state('error', `工程恢复失败，已暂停自动保存：${(error as Error).message}`) }
  }
  async function flushProject() {
    if (!initialized) throw new Error('工程尚未恢复完成')
    const deadline = Date.now() + 30000
    const drain = async () => {
      while (saving || queued) {
        if (disposed || Date.now() >= deadline) throw new Error('等待工程保存超时，请保留当前页面重试')
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    }
    // save() coalesces background requests and returns early when a save is active.
    // A versioned export/leave must await that request AND its queued successors.
    await drain()
    await save()
    await drain()
    if (dirty || conflict || authPaused) throw new Error('请先完成工程保存，再导出或离开当前工程')
  }
  async function exportFigure(target: string, format: string, dpi?: number, publish?: (file: File, revision: number) => Promise<any>) {
    if (!initialized) throw new Error('工程尚未恢复完成')
    if (!['map', 'layout'].includes(target) || !['png', 'pdf', 'svg'].includes(format) || (target === 'map' && format !== 'png')) {
      throw new Error('地图支持 PNG，布局支持 PNG、PDF 或 SVG')
    }
    if (exportSlot) throw new Error('已有导出正在执行，请稍后重试')
    if (dpi !== undefined && (target !== 'layout' || !Number.isFinite(dpi) || dpi < 36 || dpi > 600)) {
      throw new Error('DPI仅用于布局导出，须为36至600的有限数值')
    }
    const layoutDpi = target === 'layout' ? dpi ?? 300 : undefined
    await flushProject()
    const exportRevision = revision
    const assistant = await rpc('ui.assistant.inspect')
    executionEpoch++
    const id = crypto.randomUUID()
    let timeout: ReturnType<typeof setTimeout>
    const bytes = new Promise<File>((resolve, reject) => {
      timeout = setTimeout(() => { exportSlot = null; reject(new Error('导出文件等待超时，请核对结果后再试，不要重复导出')) }, 90000)
      exportSlot = { id, resolve, reject }
    })
    // Keep rejection handled even when the native command fails before a file is generated.
    void bytes.catch(() => undefined)
    post({ nativeGIS: 'prepare-export', id, format })
    try {
      await rpc(target === 'map' ? 'ui.exportMap' : 'ui.exportLayout', { format, ...(HARNESS_MODE ? { _host_versioned: true } : {}), ...(layoutDpi === undefined ? {} : { dpi: layoutDpi }) })
      const file = await bytes
      if (publish) return await publish(file, exportRevision)
      const upload = new FormData(); upload.append('file', file)
      const artifact = await request(base + '/exports', { method: 'POST', body: upload, headers: { 'X-Project-Revision': String(exportRevision) } })
      onResult(artifact.id)
      let receipt_warning: string | undefined
      await rpc('ui.assistant.exportResult', { generation: assistant.generation, asset_id: artifact.id, url: `${SERVICE_PREFIX}/api/assets/${artifact.id}/file`,
        format, width: artifact.width, height: artifact.height }).catch(() => { receipt_warning = '文件已保存，但助手回执未更新；可在工程导出记录中下载。' })
      return { ok: true, receipt_warning, asset_id: artifact.id, url: `${SERVICE_PREFIX}/api/assets/${artifact.id}/file`, format, dpi: layoutDpi, width: artifact.width, height: artifact.height,
        message: '图稿已导出并保存到当前工程的导出记录。需要修改请继续编辑地图或布局元素后重新导出。' }
    } finally {
      clearTimeout(timeout!); exportSlot = null; executionEpoch++; post({ nativeGIS: 'cancel-export', id })
    }
  }
  async function tool(name: string, args: Record<string, any>, _parentTurn: string, _requestId: string, callId: string) {
    if (activeTool) throw new Error('上一项导出尚未完成')
    const snapshot = JSON.parse((await rpc('ui.hostSnapshot')).text)
    delete snapshot._host_assistant
    delete snapshot._host_chats
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(snapshot)))
    const stateKey = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
    const admission = await rpc('ui.hostToolBegin', { id: callId, name, args, stateKey })
    if (!admission.execute) return { ok: true, reused: true, executed: false, previous: admission.previous }
    activeTool = true
    let observed: any
    try {
      if (name === 'export_figure') {
        onActivity('正在从当前地图或布局导出…')
        observed = await exportFigure(args.target, args.format, args.dpi); return observed
      }
      throw new Error('旧版像素修图已停用，请修改地图或布局元素后重新导出')
    } catch (error) {
      observed = { ok: false, error: (error as Error).message }; throw error
    } finally {
      try { await rpc('ui.hostToolFinish', { id: callId, result: observed ?? { ok: false, error: 'Host action interrupted; reconcile results before retry' } }); await save() }
      finally { activeTool = false; onActivity(''); onResult() }
    }
  }
  function receive(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || disposed) return
    const data = event.data
    if (HARNESS_MODE && data?.rustgis === 'host-export') {
      const { target, format, dpi } = data.request || {}
      void exportFigure(target, format, dpi ?? undefined).then(async artifact => {
        const response = await fetch(`${SERVICE_PREFIX}/api/assets/${artifact.asset_id}/file`)
        if (!response.ok) throw new Error('文件已保存，但下载失败；请在导出记录中重试')
        const url = URL.createObjectURL(await response.blob())
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = `图稿.${format}`; anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 10000)
      }).catch(error => state('error', `导出未完成：${error.message}`))
    }
    if (data?.nativeGIS === 'manual-export') {
      const form = new FormData(); form.append('file', new File([data.bytes], data.name));
      void request(base + '/exports', { method: 'POST', body: form }).then(onResult).catch(e => state('error', `文件已下载，但导出记录未保存：${e.message}`))
    }
    if (data?.nativeGIS === 'auth-expired') window.dispatchEvent(new Event('native-auth-expired'))
    // Emitted only when appearance changes, directly from the native render loop.
    // Keep this independent of chat polling and project serialization/storage.
    if (data?.rustgis === 'appearance' && typeof data.dark === 'boolean' && Number.isFinite(data.scale) && data.scale > 0) {
      options.onAppearance?.(data.dark, data.scale)
    }
    if (data?.rustgis === 'host-projects') options.onProjects?.()
    if (data?.rustgis === 'assistant-attach') options.onAttach?.()
    if (data?.rustgis === 'ready' && !initializing) initializing = initialize()
    if (data?.nativeGIS === 'turn-bound') {
      const job = pending.get(data.id); if (job) { clearTimeout(job.timer); pending.delete(data.id); job.resolve(true) }
    }
    if (data?.rustgis === 'result') {
      const job = pending.get(data.id)
      if (job) { clearTimeout(job.timer); pending.delete(data.id); if (data.ok) job.resolve(data.value); else job.reject(new Error(data.error)) }
    }
    if (['project', 'project-changed'].includes(data?.rustgis) && initialized) { changes++; dirty = true; void save() }
    if (data?.workspace !== workspace) return
    if (data.nativeGIS === 'model-request' && typeof data.turn === 'string' && /^[0-9a-f-]{36}$/i.test(data.turn)) {
      if (nativeTurn !== data.turn) { nativeReportedBusy = undefined; nativeHeartbeatAt = 0 }
      nativeTurn = data.turn
    }
    if (data.nativeGIS === 'engine-ready' && !initializing) initializing = initialize()
    if (data.nativeGIS === 'dirty') { changes++; dirty = true }
    if (data.nativeGIS === 'export' && exportSlot && exportSlot.id === data.id) {
      exportSlot.resolve(new File([data.bytes], data.name, { type: data.name.endsWith('.pdf') ? 'application/pdf' : 'image/png' }))
    }
    if (data.nativeGIS === 'export-error' && exportSlot && exportSlot.id === data.id) exportSlot.reject(new Error('导出文件读取失败'))
    if (data.nativeGIS === 'task-context') {
      void (async () => {
        const context = await rpc('ui.hostToolContext')
        if (context.restored) {
          const scope = await request(base + '/host-scope', json({ objective: context.objective }))
          await rpc('ui.hostToolResumeAuthority', { objective: context.objective, allowed: scope.allowed })
          return await rpc('ui.hostToolContext')
        }
        return context
      })().then(result => post({ nativeGIS:'host-result', id:data.id, result }),
        error => post({ nativeGIS:'host-result', id:data.id, result:{ allowed:[], error:error.message } }))
    }
    if (data.nativeGIS === 'host-tool') {
      if (!toolResults.has(data.id)) toolResults.set(data.id, tool(data.name, data.args, data.turn, data.id, data.call_id))
      void toolResults.get(data.id)!.then(
        result => post({ nativeGIS: 'host-result', id: data.id, result }),
        error => post({ nativeGIS: 'host-result', id: data.id, result: { ok: false, error: error.message } }),
      )
    }
  }
  async function flushBeforeLeave() {
    if (activeTool) throw new Error('导出正在执行，请完成或取消后离开工作区')
    if (!initialized) throw new Error('工程尚未恢复，不能离开当前工作区')
    await flushProject()
  }
  const navigate = (event: MouseEvent) => {
    const anchor = (event.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor || anchor.target || anchor.hasAttribute('download') || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    const next = new URL(anchor.href, location.href)
    if (next.origin !== location.origin || next.pathname === location.pathname) return
    event.preventDefault(); event.stopPropagation()
    void flushBeforeLeave().then(() => location.assign(next.href)).catch(e => state('error', e.message))
  }
  document.addEventListener('click', navigate, true)
  const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty || saving || activeTool) { event.preventDefault(); event.returnValue = '' } }
  const visibility = () => { if (document.hidden) void save() }
  window.addEventListener('message', receive)
  window.addEventListener('beforeunload', beforeUnload)
  document.addEventListener('visibilitychange', visibility)
  // The frame may have announced readiness before React's effect attached.
  post({ nativeGIS: 'host-listening' })
  function bindTurn(binding: { turn: string; objective: string } | null): Promise<unknown> {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('助手消息绑定超时，请刷新页面后重试')) }, 5000)
      pending.set(id, { resolve, reject, timer }); post({ nativeGIS: 'bind-turn', id, binding })
    })
  }
  async function sendWithAttachments(conversationId: string, text: string, files: AssistantFile[], importIds: string[], onProgress: (text: string) => void) {
    if (HARNESS_MODE) throw new Error('请在 DSH 对话中发送任务')
    if ((await rpc('ui.assistant.inspect')).busy) throw new Error('请先等待或停止当前任务')
    for (const file of files.filter(f => importIds.includes(f.id))) {
      const objects = projectObjects((await rpc('ui.hostSnapshot')).text)
      const previous = attachmentContext.imports[file.id]
      if (previous?.length && previous.every(id => objects.includes(id))) continue
      onProgress(`正在导入 ${file.filename}`)
      const response = await fetch(`${SERVICE_PREFIX}/api/assets/${file.asset_id}/file`, { cache: 'no-store', credentials: 'same-origin' })
      if (!response.ok) throw new Error(`无法读取 ${file.filename}（${response.status}）`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      await rpc('ui.hostImport', { name: file.filename, bytes: Array.from(bytes) })
      const after = projectObjects((await rpc('ui.hostSnapshot')).text)
      attachmentContext.imports[file.id] = after.filter(id => !objects.includes(id))
      changes++; dirty = true
      if (!attachmentContext.imports[file.id].length) throw new Error(`${file.filename} 尚未形成图层或数据表，请先在地图中完成导入设置，再发送`)
      await flushProject()
    }
    onProgress('正在保存工程并提交消息')
    await flushProject()
    const key = JSON.stringify([conversationId, text, files.map(f => f.id)])
    if (!pendingMessage || pendingMessage.key !== key) pendingMessage = { key, body: {
      conversation_id: conversationId, client_message_id: crypto.randomUUID(), text,
      attachment_ids: files.map(f => f.id), expected_project_revision: revision,
    } }
    const dispatch = await attachmentApi.send(pendingMessage.body).catch(error => {
      // A definitive API rejection has not dispatched a model task. Permit a fresh
      // revision/connection after correction; retain the key on transport uncertainty.
      if (error instanceof AssistantFilesApiError && error.status >= 400 && error.status < 500) pendingMessage = null
      throw error
    })
    if (dispatch.state !== 'queued') { pendingMessage = null; throw new Error('这条消息已经被助手接收，请查看对话结果，不要重复执行') }
    await bindTurn({ turn: dispatch.turn_id, objective: text })
    const current = await rpc('ui.assistant.inspect')
    onProgress('正在交给 AI 助手')
    const result = await rpc('ui.assistant.action', { action: 'send', text, generation: current.generation })
    pendingMessage = null; changes++; dirty = true
    return { ...result, attachment_client_id: attachmentContext.current }
  }
  return {
    workspace, save, exportFigure, flushBeforeLeave,
    connectionReady: () => initialized && !authPaused,
    engineActivity: () => ({ busy: savePaused || harnessExecuting || activeTool || exportSlot !== null, epoch: executionEpoch }),
    async harnessRefreshSaved() {
      // A retained conversation may show an older, clean snapshot after another
      // conversation edited this project. Never discard a local edit to rebind.
      if (!HARNESS_MODE || !initialized || savePaused || harnessExecuting || activeTool) throw new Error('工程尚未就绪，请等待当前操作完成')
      const saved = await request(base + '/project')
      if (saved.revision === revision) return
      const snapshot = wrapSnapshot(await rpc('ui.hostSnapshot'))
      if (saving || dirty || conflict || snapshot.text !== lastText) throw new Error('本机有未同步修改，无法自动切换到工程新版本；请先保留本机备份并核对')
      if (!saved.text) throw new Error('云端工程内容为空，保留本机工程')
      savePaused = true
      try {
        attachmentContext = restoreAttachmentContext(saved.text, workspace)
        await rpc('ui.hostRestore', { text: saved.text })
        revision = saved.revision; lastText = wrapSnapshot(await rpc('ui.hostSnapshot')).text
        dirty = false; await draftStore(draftKey, null)
        state('saved', `已同步工程最新版本 ${revision}`)
      } finally { savePaused = false }
    },
    harnessFreeze() {
      if (HARNESS_MODE) { savePaused = true; harnessAbort?.abort(); void rpc('ui.hostHarnessCancel').catch(() => undefined) }
    },
    harnessCancel(reason?: string) { harnessAbort?.abort(new Error(reason || '任务已取消，未提交的修改不会保存')); void rpc('ui.hostHarnessCancel').catch(() => undefined) },
    async harnessReconcile() { if (!harnessRecovery) return false; await harnessRecovery(); harnessRecovery = undefined; savePaused = false; conflict = false; return true },
    harnessBlocked() { return HARNESS_MODE && savePaused && conflict },
    async harnessExecute(job: { id: string; operation: { kind: string; action?: string; command?: string; params?: Record<string, unknown>; target?: string; format?: string; dpi?: number; id?: string; version?: number; resource?: string; query?: string; limit?: number; capabilityKind?: string; before?: string; after?: string } }, control: (action: string, data?: Record<string, unknown>, signal?: AbortSignal, binary?: boolean) => Promise<any>) {
      if (!HARNESS_MODE || savePaused || activeTool || harnessExecuting) throw new Error('工程执行通道尚未就绪或已有任务')
      harnessExecuting = true; executionEpoch++
      harnessAbort = new AbortController()
      try { await flushProject() }
      catch (error) { harnessExecuting = false; executionEpoch++; throw error }
      savePaused = true
      const original: Snapshot = await rpc('ui.hostSnapshot').then(wrapSnapshot).catch(error => { savePaused = false; harnessExecuting = false; executionEpoch++; throw error })
      let terminal = false
      const accept = async (receipt: any, text?: string) => {
        if (receipt.status !== 'succeeded') throw new Error('执行没有成功提交')
        if (text === undefined) {
          const saved = await request(base + '/project')
          await rpc('ui.hostRestore', { text: saved.text })
          revision = saved.revision
          text = wrapSnapshot(await rpc('ui.hostSnapshot')).text
        } else revision = receipt.result.project_revision
        lastText = localText = text!; dirty = false; conflict = false; queued = false
        await draftStore(draftKey, null)
        state('saved', `DSH 操作已保存 · 版本 ${revision}`)
        terminal = true
        return receipt
      }
      try {
        // Classify using the running registry, never a model-supplied flag.
        // Missing metadata is conservative: protect a potential edit first.
        let changesProject: boolean | undefined
        if (job.operation.kind === 'command') {
          const detail = await rpc('ui.hostHarnessCommand', { command: 'analysis.describeCapability',
            params: { kind: 'command', id: job.operation.command } }).catch(() => null)
          // info.commands is an explicitly read-only registry listing excluded
          // from describeCapability to avoid recursive catalog disclosure.
          changesProject = job.operation.command === 'info.commands' ? false : detail?.detail?.changesProject !== false
          // STAC search's registered default adds footprints. Explicitly
          // disabling them is a query only; its network approval still applies.
          if (job.operation.command === 'stac.search' && job.operation.params?.footprints === false) changesProject = false
        }
        const admission = await control('start', { executionId: job.id, expectedRevision: revision, changesProject })
        if (!admission.execute) {
          if (admission.status === 'succeeded') return await accept(admission)
          throw new Error('同一执行已有未确认记录，不自动重放')
        }
        const operation = job.operation
        if (operation.kind === 'export') {
          const receipt = await exportFigure(operation.target!, operation.format!, operation.dpi, async file => {
            const bytes = new Uint8Array(await file.arrayBuffer())
            let binary = ''
            for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
            return control('export', { executionId: job.id, filename: file.name, data_base64: btoa(binary) })
          })
          const accepted = await accept(receipt, original.text)
          onResult(receipt.result.observed.asset.id)
          return accepted
        }
        async function skill() {
          const selected = await request(base + '/workbench')
          const id = operation.id || selected.skill?.id
          const version = operation.version || (!operation.id ? selected.skill?.version : undefined)
          if (!id) return { selected: null, catalog: await request(`${SERVICE_PREFIX}/api/gis/skills`) }
          const path = `${SERVICE_PREFIX}/api/gis/skills/${encodeURIComponent(id)}${version ? `?version=${version}` : ''}`
          const value = await request(path)
          if (operation.resource) {
            const encoded = value.resources?.[operation.resource]
            if (!encoded) throw new Error('Skill 中没有该资源')
            if (encoded.length > 1024 * 1024) throw new Error('资源超过读取预算，请在 Skill 库中查看')
            const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
            let text: string
            try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new Error('该资源是二进制文件，请在 Skill 库中下载') }
            return { id, version: value.version, resource: operation.resource, text, executed: false }
          }
          return { ...value, resources: Object.keys(value.resources || {}), executed: false }
        }
        async function discovery() {
          const result = await rpc('ui.hostHarnessCommand', { command: 'analysis.capabilities', params: { query: operation.query, limit: operation.limit ?? 12 } })
          // The dedicated DSH entry discloses parameter details only when requested.
          const { commands, tools, ...summary } = result
          return { ...summary, commands: commands.map(({ params: _params, ...item }: Record<string, unknown>) => item), tools }
        }
        async function diff() {
          const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
          if (!operation.before || !uuid.test(operation.before) || operation.after && !uuid.test(operation.after)) throw Error('请使用命名版本 ID；可先调用 jwzt_versions')
          return request(base + '/version-diff', json({ before: operation.before, after: operation.after, expected_revision: revision }))
        }
        async function command() {
          const input = { command: operation.command, params: operation.params || {}, execution_id: job.id }
          try {
            let result = await rpc('ui.hostHarnessCommand', input)
            if (!result?.harness_approval) return result
            state('saving', result.harness_approval.files ? '等待 DSH 单次文件读取审批；尚未读取文件' : '等待 DSH 单次联网审批；尚未联网执行')
            const approval = await control('approval', { executionId: job.id, review: result.harness_approval }, harnessAbort!.signal)
            if (harnessAbort?.signal.aborted) throw Error('任务已取消，读取未执行')
            if (!approval.allowed || approval.request_id !== result.harness_approval.request_id) throw Error('未获得匹配的单次批准')
            result = await rpc('ui.hostHarnessCommand', { ...input, approval: approval.request_id, stage: 'authorize' })
            if (result?.harness_file) {
              if (result.harness_file.request_id !== approval.request_id || operation.command !== 'layer.addData') throw Error('文件读取请求与审批不一致')
              if (harnessAbort?.signal.aborted) throw Error('任务已取消，文件未读取')
              state('saving', '已获本次批准，正在读取指定 Shapefile 及配套文件')
              const transferred = await control('file-import', { executionId: job.id }, harnessAbort!.signal)
              if (harnessAbort?.signal.aborted) throw Error('文件读取已取消，数据未导入')
              const imported = await rpc('ui.hostHarnessCommand', { ...input, approval: approval.request_id, stage: 'complete', response: JSON.stringify({ files: transferred.files }) })
              return { ...imported, source_files: transferred.manifest, storage: 'embedded', source_unchanged: 'read_only_transport' }
            }
            if (!result?.harness_network) return result
            const network = result.harness_network
            if (harnessAbort?.signal.aborted) throw Error('任务已取消，读取未执行')
            if (network.request_id !== approval.request_id) throw Error('联网请求与审批不一致')
            const signal = AbortSignal.any([harnessAbort!.signal, AbortSignal.timeout(network.kind === 'dem' ? 1200000 : 60000)])
            let text: string
            if (network.kind === 'dem') {
              if (!Array.isArray(network.urls) || network.urls.length < 1 || network.urls.length > 4) throw Error('DEM 资产清单无效')
              const form = new FormData(); let total = 0
              for (let i = 0; i < network.urls.length; i++) {
                state('saving', `正在下载 DEM ${i + 1}/${network.urls.length}；完成前不会提交工程`)
                const bytes: Uint8Array = await control('dem-asset', { executionId: job.id, index: i }, signal, true)
                total += bytes.length
                if (total > 192 * 1024 * 1024) throw Error('DEM 资产合计超过 192 MiB')
                form.append('files', new Blob([bytes.buffer as ArrayBuffer], { type: 'image/tiff' }), `dem-${i}.tif`)
              }
              state('saving', '正在裁剪、拼接 DEM 并转换为米制栅格')
              const prepared = await request(base + `/dem/${job.id}/prepare`, { method: 'POST', body: form, signal })
              text = JSON.stringify(prepared)
            } else {
              const bytes = await fetchBounded(network.url, 4 * 1024 * 1024, signal)
              text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
            }
            if (signal.aborted) throw Error('任务已取消，DEM 未导入')
            try {
              return await rpc('ui.hostHarnessCommand', { ...input, approval: approval.request_id, stage: 'complete', response: text })
            } catch (error) { throw Error(`联网取数已完成，但结果导入未提交：${(error as Error).message}`) }
          } finally { await rpc('ui.hostHarnessCancel').catch(() => undefined) }
        }
        async function recipe() {
          const plan = admission.result?.recipe
          if (!plan) throw new Error('后端没有返回已核对的科研配方，请更新配套服务')
          if (operation.action !== 'run') return plan
          const results = []
          for (const [index, step] of plan.steps.entries()) {
            if (harnessAbort?.signal.aborted) throw new Error('科研配方已取消，候选未提交')
            state('saving', `科研配方 ${index + 1}/${plan.steps.length}：${step.command}`)
            results.push(await rpc('ui.hostHarnessCommand', { ...step, execution_id: job.id }))
          }
          if (harnessAbort?.signal.aborted) throw new Error('科研配方已取消，候选未提交')
          state('saving', '正在独立核对坡度像元、源数据和工程差异')
          return { recipe: plan.id, steps: results }
        }
        async function provenance() {
          if (operation.id && !/^[0-9a-f-]{36}$/i.test(operation.id)) throw new Error('请使用科研配方回执中的 execution_id')
          return request(base + '/scientific-recipes' + (operation.id ? `/${operation.id}/report` : ''))
        }
        const result = operation.kind === 'recipe' ? await recipe()
          : operation.kind === 'provenance' ? await provenance()
          : operation.kind === 'discover' ? await discovery()
          : operation.kind === 'describe' ? await rpc('ui.hostHarnessCommand', { command: 'analysis.describeCapability', params: { kind: operation.capabilityKind, id: operation.id, ...(operation.params === undefined ? {} : { params: operation.params }) } })
          : operation.kind === 'versions' ? await request(base + '/versions')
          : operation.kind === 'diff' ? await diff()
          : operation.kind === 'inspect' ? await rpc('ui.hostWorkbench')
          : operation.kind === 'command' ? await command()
          : operation.kind === 'skill' ? await skill()
          : (() => { throw new Error('不支持的工程操作') })()
        const candidate: Snapshot = wrapSnapshot(await rpc('ui.hostSnapshot'))
        const receipt = await control('commit', { executionId: job.id, ...await harnessSnapshot(candidate.text),
          warnings: candidate.warnings, result: { operation: operation.kind, value: result } })
        return await accept(receipt, candidate.text)
      } catch (error) {
        // Cancel under the same project lock before rolling the browser back.
        // A commit whose HTTP reply was lost must win over a late cancellation.
        const reconcile = async () => {
          const receipt = await control('failed', { executionId: job.id, error: (error as Error).message })
          if (receipt.status === 'succeeded') return accept(receipt)
          const saved = await request(base + '/project')
          if (saved.revision !== revision) throw Error('云端工程已有更新，不能用本机回滚覆盖')
          await rpc('ui.hostRestore', { text: original.text })
          lastText = localText = wrapSnapshot(await rpc('ui.hostSnapshot')).text
          await control('settled', { executionId: job.id, error: (error as Error).message })
          dirty = false; queued = false; terminal = true
          conflict = false
          state('saved', `操作未提交 · 保留版本 ${revision}`)
        }
        try {
          const recovered = await reconcile()
          if (recovered) return recovered
          Object.assign(error as Error, { harnessSettled: true })
        } catch {
          harnessRecovery = reconcile
          conflict = true
          await draftStore(draftKey, { ...original, base_revision: revision })
          state('conflict', '暂时无法核对执行结果，未保存内容已保留。请先重试核对；不会自动丢弃本机内容或重做操作。')
        }
        throw error
      } finally { if (terminal) savePaused = false; harnessExecuting = false; executionEpoch++ }
    },
    async transaction<T>(work:()=>Promise<T>):Promise<T> {
      if (savePaused || (await rpc('ui.assistant.inspect')).busy) throw new Error('已有任务执行中，请等待完成')
      await flushProject()
      const original: Snapshot = wrapSnapshot(await rpc('ui.hostSnapshot'))
      savePaused = true
      try { return await work() }
      catch (error) { await rpc('ui.hostRestore',{text:original.text}); throw error }
      finally { savePaused=false;changes++;dirty=true;await flushProject() }
    },
    revision: () => revision,
    flush: flushProject,
    setTheme: (dark: boolean) => rpc('ui.theme', { dark }),
    workbench: (params = {}) => rpc('ui.hostWorkbench',params),
    preview: () => rpc('ui.hostPreview') as Promise<{svg:string}>,
    async command(command: string, params: Record<string,unknown> = {}, readOnly = false) {
      if (!readOnly && (await rpc('ui.assistant.inspect')).busy) throw Error('请先等待或停止当前 AI 任务')
      const result = readOnly && command==='layout.inspect' ? await rpc('ui.hostLayoutInspect',params) : readOnly && command==='labels.fonts' ? await rpc('ui.hostFonts',params) : await rpc('ui.hostCommand',{command,params})
      if (!readOnly) { changes++;dirty=true;await save() }
      return result
    },
    selectedAttachments: () => attachmentContext.selected[attachmentContext.current] || [],
    selectedImports: () => attachmentContext.importSelected?.[attachmentContext.current],
    setSelectedAttachments(ids: string[], importIds?: string[]) {
      attachmentContext.selected[attachmentContext.current] = ids
      if (importIds) { attachmentContext.importSelected ||= {}; attachmentContext.importSelected[attachmentContext.current] = importIds }
      changes++; dirty = true
    },
    async resumeAuth() { authPaused = false; if (!initialized) { await initialize() } else { await save() } },
    async commandSearch() {
      // The palette belongs to the canvas: move browser keyboard focus there as well.
      // On narrow screens the assistant covers the canvas, so reveal GIS first.
      const assistant = document.querySelector<HTMLElement>('.gis-assistant .ai:not([hidden])');
      if (assistant && frame.getBoundingClientRect().width - assistant.getBoundingClientRect().width < 360) {
        await rpc('ui.pane.assistant', { close: true });
      }
      frame.contentWindow?.focus();
      frame.contentDocument?.getElementById('rustgis_canvas')?.focus();
      return rpc('ui.commandSearch');
    },
    snapshot: async (): Promise<Snapshot> => wrapSnapshot(await rpc('ui.hostSnapshot')),
    async renameProject(name: string) { await rpc('ui.hostRenameProject', { name }); changes++; dirty = true; await save(); if (dirty || conflict || authPaused) throw new Error('名称尚未同步，请先处理工程保存状态') },
    async importMaterial(name: string, bytes: number[]) { const result = await rpc('ui.hostImport', { name, bytes }); changes++; dirty = true; await save(); return result },
    async importProject(text: string) { if ((await rpc('ui.assistant.inspect')).busy) throw new Error('任务执行中，请先停止'); await rpc('ui.hostRestore', { text }); attachmentContext = restoreAttachmentContext(text, workspace); pendingMessage = null; changes++; dirty = true; await save() },
    async assistantSnapshot() {
      const result = await rpc('ui.assistant.inspect')
      const executing = !!(result.busy || result.compacting || result.pending)
      if (!HARNESS_MODE && nativeTurn && (nativeReportedBusy !== executing || executing && Date.now() - nativeHeartbeatAt > 3000)) {
        const reportedTurn = nativeTurn
        try {
          await request(base + `/agent-runs/${reportedTurn}/state`, json({ busy: executing }))
          if (nativeTurn === reportedTurn) { nativeReportedBusy = executing; nativeHeartbeatAt = Date.now() }
        } catch (error) {
          if (nativeTurn !== reportedTurn) return { ...result, attachment_client_id: attachmentContext.current }
          const status = (error as { status?: number }).status
          if (status === 409 || status === 423) {
            await rpc('ui.assistant.action', { action: 'stop', generation: result.generation })
            savePaused = true; conflict = true
            state('conflict', '网站执行连接已结束或工程已交给 DSH；已停止当前任务，请核对云端版本后继续')
          } else if (status !== 404) throw error // first heartbeat may precede gateway admission
        }
      }
      // Observe chat-only changes too: final model replies do not necessarily edit the map.
      // View-only state (open/focus/width/theme/undo availability) is not project content.
      const signature = JSON.stringify([result.serial, result.draft, result.font, result.history,
        result.conversation, result.task, result.generation, result.busy, result.paused, result.compacting])
      if (signature !== assistantSaveState) { assistantSaveState = signature; changes++; dirty = true }
      return { ...result, attachment_client_id: attachmentContext.current }
    },
    async assistantAction(params: Record<string, unknown>) {
      if (HARNESS_MODE) {
        if (params.action === 'send' && typeof params.text === 'string') {
          window.parent.postMessage({ jwzt: 'draft-request', text: params.text }, location.origin)
          return { routed_to: 'dsh_draft', submitted: false }
        }
        throw new Error('请使用 DSH 对话与模型设置')
      }
      const changing = ['new','switch','delete'].includes(String(params.action))
      const before = changing ? await rpc('ui.assistant.inspect') : null
      while (before && attachmentContext.history.length < before.history.length) attachmentContext.history.push(crypto.randomUUID())
      if (params.action === 'send') await bindTurn(null)
      const result = await rpc('ui.assistant.action', params)
      if (before) changeAttachmentConversation(attachmentContext, String(params.action), params.id as number | undefined, !!before.conversation.entries.length || !!before.draft)
      if (params.action !== 'presentation') { changes++; dirty = true }
      return { ...result, attachment_client_id: attachmentContext.current }
    },
    sendWithAttachments,
    assistantPane: (params: Record<string, unknown>) => HARNESS_MODE ? Promise.resolve({ open: false }) : rpc('ui.pane.assistant', params),
    openAssistant() {
      if (HARNESS_MODE) { window.parent.postMessage({ jwzt: 'focus-chat' }, location.origin); return Promise.resolve() }
      return rpc('ui.pane.assistant', { open: true })
    },
    async downloadProject() {
      const snapshot: Snapshot = initialized ? wrapSnapshot(await rpc('ui.hostSnapshot')) : { text: localText, warnings: [] }
      if (!snapshot.text) throw new Error('暂无可下载的工程')
      const url = URL.createObjectURL(new Blob([snapshot.text], { type: 'application/json' }))
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'project.rgis'; anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    },
    async reloadSaved() {
      const saved = await request(base + '/project')
      if (!saved.text) throw new Error('云端尚无工程')
      attachmentContext = restoreAttachmentContext(saved.text, workspace)
      await rpc('ui.hostRestore', { text: saved.text })
      revision = saved.revision; lastText = wrapSnapshot(await rpc('ui.hostSnapshot')).text; conflict = false; dirty = false; initialized = true; savePaused = false; harnessRecovery = undefined
      await draftStore(draftKey, null); state('saved', `已载入云端版本 ${revision}`)
    },
    dispose() {
      harnessAbort?.abort()
      window.removeEventListener('native-auth-expired', pauseAuth)
      disposed = true; if (timer) clearInterval(timer)
      window.removeEventListener('message', receive); window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('click', navigate, true)
      pending.forEach(job => { clearTimeout(job.timer); job.reject(new Error('工作区已关闭')) }); pending.clear()
      exportSlot?.reject(new Error('工作区已关闭'))
    },
  }
}
