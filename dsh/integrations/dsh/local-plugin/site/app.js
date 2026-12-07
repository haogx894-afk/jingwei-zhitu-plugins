const $ = id => document.getElementById(id), frame = $('engine'), cover = $('cover')
const clientId = crypto.randomUUID(), pending = new Map(), seen = new Set()
let sessionId, project, ready = false, initializing = false, bound = false, busy = false, blocked = false, dirty = false, dirtyEpoch = 0, lastText = '', currentJob = null, exportSlot = null, polling = false
const status = (message, error = false) => { $('status').textContent = message; $('status').classList.toggle('error', error) }
function lock(message) { cover.hidden = !message; cover.textContent = message || ''; for (const b of document.querySelectorAll('nav button')) b.disabled = !!message && !['help', 'backup', 'skills'].includes(b.id) }
const post = data => frame.contentWindow?.postMessage(data, location.origin)
async function api(action, data = {}) {
  const response = await fetch('/jwzt-local/control/' + action, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, clientId, ...data }) })
  const value = await response.json(); if (!response.ok) throw Error(value.error || `本地连接 ${response.status}`); return value
}
function rpc(command, params = {}, ms = 90000) {
  const id = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error('引擎未在时限内返回，请保留页面；未确认的任务不会重放')) }, ms)
    pending.set(id, { resolve, reject, timer }); post({ rustgis: 'run', id, command, params })
  })
}
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a')
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function detail(title, text) {
  $('detail-title').textContent = title; $('detail-body').replaceChildren()
  const pre = document.createElement('pre'); pre.textContent = typeof text === 'string' ? text : JSON.stringify(text, null, 2); $('detail-body').append(pre); $('detail').showModal()
}
async function flush(name) {
  const epoch = dirtyEpoch, snap = await rpc('ui.hostSnapshot')
  if (snap.text !== lastText) {
    const saved = await api('save', { revision: project.revision, text: snap.text, name })
    project = { ...project, ...saved, text: snap.text }; lastText = snap.text
  }
  dirty = dirtyEpoch !== epoch
  status(`已保存到本机 · 修订 ${project.revision}${snap.warnings?.length ? ' · ' + snap.warnings.join('；') : ''}`)
}
async function initialize() {
  if (initializing || !bound) return; initializing = true
  try {
    if (project.text) await rpc('ui.hostRestore', { text: project.text })
    else await rpc('ui.hostNewProject', { name: '本地绘图体验' })
    lastText = project.text || ''; await flush(); ready = true; lock(null)
  } catch (e) { blocked = true; lock('工程未恢复，请保留页面与本地数据；' + e.message); status(e.message, true) }
}
async function connect(id) {
  if (sessionId) return
  sessionId = id
  try {
    const binding = await api('bind'); bound = true; project = binding.project
    frame.src = '/jwzt-local/engine/?agent-host&harness-host&lang=zh&workspace=' + binding.key
  } catch (e) { sessionId = null; status(e.message, true); setTimeout(() => connect(id), 5000) }
}
async function boundedFetch(url, limit, signal) {
  const parsed = new URL(url); if (parsed.protocol !== 'https:') throw Error('仅支持 HTTPS 数据服务')
  const r = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal })
  if (!r.ok || !r.body) throw Error(`数据服务返回 ${r.status}`)
  const reader = r.body.getReader(), chunks = []; let total = 0
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > limit) throw Error('联网响应超过 4 MiB'); chunks.push(value) } }
  finally { await reader.cancel().catch(() => {}) }
  const bytes = new Uint8Array(total); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.length }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}
async function command(job) {
  const input = { command: job.operation.command, params: job.operation.params || {}, execution_id: job.id }
  try {
    let result = await rpc('ui.hostHarnessCommand', input)
    if (!result?.harness_approval) return result
    status('等待 DSH 允许一次；尚未联网')
    const grant = await api('approval', { executionId: job.id, review: result.harness_approval })
    if (job.abort.signal.aborted || !grant.allowed || grant.request_id !== result.harness_approval.request_id) throw Error('未取得匹配的批准，未联网')
    result = await rpc('ui.hostHarnessCommand', { ...input, approval: grant.request_id, stage: 'authorize' })
    if (!result?.harness_network) return result
    const net = result.harness_network
    if (net.request_id !== grant.request_id || net.kind === 'dem') throw Error('本地版不提供该联网处理')
    const response = await boundedFetch(net.url, Math.min(net.max_bytes || 4194304, 4194304), AbortSignal.any([job.abort.signal, AbortSignal.timeout(60000)]))
    if (job.abort.signal.aborted) throw Error('任务已取消')
    return await rpc('ui.hostHarnessCommand', { ...input, approval: grant.request_id, stage: 'complete', response })
  } finally { await rpc('ui.hostHarnessCancel').catch(() => {}) }
}
async function exportFigure(op, executionId) {
  if (!['map', 'layout'].includes(op.target) || !['png', 'pdf', 'svg'].includes(op.format) || op.target === 'map' && op.format !== 'png') throw Error('地图支持 PNG，布局支持 PNG/PDF/SVG')
  const id = crypto.randomUUID(); let timer
  const bytes = new Promise((resolve, reject) => { timer = setTimeout(() => reject(Error('等待导出文件超时')), 90000); exportSlot = { id, resolve, reject } })
  bytes.catch(() => {})
  post({ nativeGIS: 'prepare-export', id, format: op.format })
  try {
    await rpc(op.target === 'map' ? 'ui.exportMap' : 'ui.exportLayout', { format: op.format, _host_versioned: true, ...(op.target === 'layout' ? { dpi: op.dpi || 300 } : {}) })
    const data = new Uint8Array(await bytes); if (data.length > 33554432) throw Error('图稿超过 32 MiB')
    let binary = ''; for (let i = 0; i < data.length; i += 16384) binary += String.fromCharCode(...data.subarray(i, i + 16384))
    const asset = await api(executionId ? 'export' : 'manual-export', { executionId, format: op.format, data: btoa(binary) })
    asset.url = '/jwzt-local/export/' + asset.filename + '?session=' + encodeURIComponent(sessionId)
    $('download').href = asset.url; $('download').hidden = false
    return asset
  } finally { clearTimeout(timer); exportSlot = null; post({ nativeGIS: 'cancel-export', id }) }
}
async function run(job) {
  if (seen.has(job.id)) return
  seen.add(job.id); busy = true; currentJob = { ...job, abort: new AbortController() }; job = currentJob
  lock('DSH 正在操作工程…'); status('正在准备执行 ' + job.operation.kind)
  try {
    await flush()
    let modifying = false
    const op = job.operation
    if (op.kind === 'command') {
      const d = await rpc('ui.hostHarnessCommand', { command: 'analysis.describeCapability', params: { kind: 'command', id: op.command } }).catch(() => null)
      modifying = op.command !== 'info.commands' && d?.detail?.changesProject !== false
      if (op.command === 'stac.search' && op.params?.footprints === false) modifying = false
    }
    if (job.abort.signal.aborted) throw Error('执行已取消')
    const started = await api('start', { executionId: job.id, revision: project.revision, modifying })
    if (started.status !== 'running') throw Error('调用已有结果，不重复执行')
    let value
    if (op.kind === 'inspect') {
      value = await rpc('ui.hostWorkbench')
      const saved = JSON.parse((await rpc('ui.hostSnapshot')).text)
      for (const map of value.maps || []) for (const layer of map.layers || []) {
        const source = saved.maps?.[map.index]?.layers?.find(l => l.id === layer.id)
        if (source?.raster) layer.raster_style = source.raster.style
      }
    }
    else if (op.kind === 'discover') {
      value = await rpc('ui.hostHarnessCommand', { command: 'analysis.capabilities', params: { query: op.query, limit: op.limit || 12 } })
      value.commands = value.commands?.map(({ params, ...item }) => ({ ...item, ...(item.id === 'raster.addDem' ? { local_trial: 'unavailable: 需要服务端 DEM 加工' } : {}) }))
    }
    else if (op.kind === 'describe') {
      value = await rpc('ui.hostHarnessCommand', { command: 'analysis.describeCapability', params: { kind: op.capabilityKind, id: op.id, ...(op.params === undefined ? {} : { params: op.params }) } })
      value.local_trial = { scientific_qa: 'not_implied', unsupported: ['raster.addDem 服务端加工', '科研配方独立核验', '云端同步'], note: '历史引擎记录不代表本地版已验证' }
    } else if (op.kind === 'command') value = await command(job)
    else if (op.kind === 'versions') value = await api('versions')
    else if (op.kind === 'diff') value = await api('diff', { before: op.before, after: op.after })
    else if (op.kind === 'export') value = await exportFigure(op, job.id)
    else throw Error('未知本地工具')
    if (job.abort.signal.aborted) throw Error('执行已取消，候选不提交')
    const snap = await rpc('ui.hostSnapshot')
    const receipt = await api('commit', { executionId: job.id, text: snap.text, observed: { operation: op.kind, value, warnings: snap.warnings } })
    if (receipt.status !== 'succeeded') throw Error(receipt.error || '没有成功提交')
    project.revision = receipt.result.project_revision; lastText = snap.text; dirty = false
    status(`DSH 操作已保存到本机 · 修订 ${project.revision}`)
  } catch (e) {
    try {
      await rpc('ui.hostHarnessCancel').catch(() => {})
      const receipt = await api('fail', { executionId: job.id, error: e.message })
      const saved = await api('load'); if (saved.text) await rpc('ui.hostRestore', { text: saved.text })
      project = saved; lastText = (await rpc('ui.hostSnapshot')).text; dirty = false
      status(receipt.status === 'succeeded' ? '已核对：操作已保存' : `操作未提交，已恢复保存工程 · ${e.message}`, receipt.status !== 'succeeded')
    } catch (recovery) { blocked = true; lock('结果待核对，请保留页面并下载工程备份。' + recovery.message); status(recovery.message, true) }
  } finally { busy = false; currentJob = null; if (!blocked) lock(null) }
}
async function tick() {
  if (!bound || polling) return; polling = true
  try {
    const { job } = await api('poll')
    if (job?.canceled && currentJob?.id === job.id) { currentJob.abort.abort(); void rpc('ui.hostHarnessCancel').catch(() => {}) }
    if (job && !busy && ready && !blocked) void run(job)
  } catch (e) { status(e.message, true) }
  finally { polling = false }
}
async function manual(work) {
  if (!ready || busy || blocked) throw Error('工作台尚未就绪或已有操作')
  busy = true; lock('正在处理本地工程…')
  try { return await work() } finally { busy = false; if (!blocked) lock(null) }
}
function click(id, work) { $(id).onclick = () => Promise.resolve().then(work).catch(e => status(e.message, true)) }
click('save', () => manual(() => flush()))
click('backup', async () => { const s = await rpc('ui.hostSnapshot'); download(s.text, '经纬知图工程.rgis', 'application/json') })
click('import', () => $('data-file').click())
click('restore', () => $('project-file').click())
$('data-file').onchange = () => manual(async () => {
  for (const file of $('data-file').files) { if (file.size > 20 * 1024 * 1024) throw Error('单个导入文件上限 20 MiB'); if (/\.rgis$/i.test(file.name)) throw Error('工程备份请用“打开工程备份”'); await rpc('ui.hostImport', { name: file.name, bytes: [...new Uint8Array(await file.arrayBuffer())] }) }
  await flush('导入数据前'); $('data-file').value = ''
}).catch(e => status(e.message, true))
$('project-file').onchange = () => manual(async () => {
  const file = $('project-file').files[0]; if (!file) return
  if (file.size > 256 * 1024 * 1024) throw Error('工程超过 256 MiB')
  await flush(); const original = lastText
  try { await rpc('ui.hostRestore', { text: await file.text() }); await flush('打开备份前') }
  catch (e) { await rpc('ui.hostRestore', { text: original }); throw e }
  $('project-file').value = ''
}).catch(e => status(e.message, true))
click('export', () => manual(async () => { await flush(); await exportFigure({ target: 'map', format: 'png' }); status('地图已导出，可点击下方链接下载') }))
click('versions', () => manual(async () => {
  await flush(); const value = await api('versions'); detail('本地版本记录', '')
  for (const v of [...value.versions].reverse()) {
    const row = document.createElement('div'); row.className = 'version'; row.textContent = `${v.name} · 修订 ${v.revision} · ${v.created_at} `
    const b = document.createElement('button'); b.textContent = '与当前比较'; b.onclick = async () => { try { const d = await api('diff', { before: v.id }); $('detail').close(); detail('版本差异', d) } catch (e) { status(e.message, true) } }; row.append(b); $('detail-body').append(row)
  }
  if (!value.versions.length) $('detail-body').textContent = '尚无修改前版本。修改工程时会自动保留。'
}))
click('help', () => detail('本地绘图体验说明', '1. 点击“导入数据”，选择 GeoJSON、CSV、GeoTIFF 或 Shapefile ZIP 等引擎支持格式。单个文件不超过 20 MiB。\n2. 在 DSH 对话说出绘图任务，要求使用 jwzt_local_* 工具。工作台需保持打开，可切回对话。\n3. 工程在本机自动保存，每个会话独立。退出前确认“已保存”；需要交给别人时下载工程备份和图稿。\n4. 修改前版本和差异保存在本机；不是云端同步，也不是科学精度认证。\n5. 不需要经纬知图账号、后端或 Docker。DSH 的模型账号仍由 DSH 管理。联网图层和 STAC 数据仍需网络，模型联网需 DSH 允许一次。\n6. 本地版不包含服务端 DEM 下载加工、科研配方独立像元核验、云端素材和 Skill 库。可导入本地 DEM 或影像，使用现有栅格分析与设色工具。\n7. 地图导出 PNG；布局可在 GIS 发布/布局界面或 DSH 工具中导出 PNG/PDF/SVG。\n8. 本机保存上限：工程原文 256 MiB、压缩后 32 MiB；图稿 32 MiB。不要把账号密码填入工程。'))
click('close', () => $('detail').close())
click('skills', async () => {
  const response = await fetch('/jwzt-local/cartography-skills.json')
  if (!response.ok) throw Error('未能读取随插件安装的制图技能')
  const skills = await response.json()
  detail('制图技能', '')
  const body = $('detail-body')
  const search = document.createElement('input')
  search.type = 'search'
  search.placeholder = '搜索名称或用途'
  search.setAttribute('aria-label', '查找制图技能')
  const list = document.createElement('div')
  body.replaceChildren(search, list)
  function show() {
    const query = search.value.trim().toLowerCase()
    list.replaceChildren()
    for (const skill of skills) {
      if (![skill.title, skill.original, skill.description].some(value => value.toLowerCase().includes(query))) continue
      const row = document.createElement('details')
      const title = document.createElement('summary')
      title.textContent = skill.title + ' · ' + skill.category
      const aim = document.createElement('p')
      aim.textContent = skill.description
      const steps = document.createElement('ol')
      for (const step of skill.steps) {
        const item = document.createElement('li')
        item.textContent = step
        steps.append(item)
      }
      const link = document.createElement('a')
      link.href = skill.source; link.target = '_blank'; link.rel = 'noopener noreferrer'
      link.textContent = skill.original
      row.append(title, aim, steps, link)
      list.append(row)
    }
    if (!list.children.length) list.textContent = '没有匹配的技能'
  }
  search.oninput = show
  show()
  search.focus()
})
window.addEventListener('message', event => {
  if (event.origin !== location.origin) return
  const data = event.data
  if (event.source === parent && data?.jwztLocal === 'session' && typeof data.sessionId === 'string') { void connect(data.sessionId); return }
  if (event.source !== frame.contentWindow) return
  if (data?.rustgis === 'ready') void initialize()
  if (data?.rustgis === 'result') { const p = pending.get(data.id); if (p) { clearTimeout(p.timer); pending.delete(data.id); data.ok ? p.resolve(data.value) : p.reject(Error(data.error)) } }
  if (ready && (data?.jwztLocal === 'dirty' || ['project', 'project-changed'].includes(data?.rustgis))) { dirty = true; dirtyEpoch++ }
  if (data?.nativeGIS === 'export' && exportSlot?.id === data.id) exportSlot.resolve(data.bytes)
  if (data?.nativeGIS === 'export-error' && exportSlot?.id === data.id) exportSlot.reject(Error('导出文件读取失败'))
  if (data?.rustgis === 'host-export') void manual(async () => { await flush(); await exportFigure(data.request) }).catch(e => status(e.message, true))
  if (data?.rustgis === 'host-projects') $('restore').click()
  if (data?.rustgis === 'assistant-attach') $('import').click()
})
window.addEventListener('beforeunload', e => { if (dirty || busy) { e.preventDefault(); e.returnValue = '' } })
window.addEventListener('pagehide', () => { if (bound) void fetch('/jwzt-local/control/release', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, clientId }) }).catch(() => {}) })
setInterval(tick, 1000)
setInterval(() => { if (ready && dirty && !busy && !blocked) void manual(() => flush()).catch(e => status(e.message, true)) }, 5000)
parent.postMessage({ jwztLocal: 'ready' }, location.origin)
