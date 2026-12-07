import { createHash, randomUUID } from 'node:crypto'
import { readDemAsset } from './demTransfer.js'
import { fileRequest, readShapefile } from './fileImport.js'
import { isDeepStrictEqual } from 'node:util'

const fail = (status, message) => Object.assign(new Error(message), { status })
const approvalDisabled = '当前 DSH 会话关闭了审批弹窗（never）。请在经纬知图连接栏点击“当前会话启用审批”，执行时仍需你允许一次。'
const isShapefileImport = operation => operation.kind === 'command' && operation.command === 'layer.addData'
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)
const executionId = (session, call) => {
  const h = createHash('sha256').update(JSON.stringify([session, call])).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** One authenticated browser owns one session/project lease. No credentials enter tool output. */
export function createControl({ backendRequest, sessionExists, sessionTitle, requestApproval, approvalPolicy, enableApproval, fetchAsset = fetch, readImport = readShapefile, now = Date.now }) {
  const bindings = new Map(), jobs = new Map(), acquiring = new Set()
  const chatWindows = new Map(), connectionRequests = new Map()
  function watchChat(sessionId, peer, notify) {
    if (disposed || peer.signal.aborted) throw fail(401, '窗口连接已关闭')
    // DSH can display a fresh chat before it creates its Agent. Listening here
    // grants no GIS access; bind still requires a real session and GIS login.
    if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160) throw fail(400, '无效对话标识')
    const windows = chatWindows.get(sessionId) || new Set()
    const entry = { peer, notify }
    windows.add(entry); chatWindows.set(sessionId, windows)
    return () => {
      windows.delete(entry)
      if (!windows.size && chatWindows.get(sessionId) === windows) chatWindows.delete(sessionId)
    }
  }
  async function connect(exec) {
    const sessionId = exec.agent?.session?.id
    const windows = chatWindows.get(sessionId)
    if (!exec.callId || !windows?.size) throw fail(409, '请在 DSH 桌面打开当前对话，再发送“绑定会话”。工作台位于该对话右侧的“经纬知图”。')
    if (windows.size !== 1) throw fail(409, '多个窗口正在显示当前对话，请只保留目标对话窗口再绑定')
    if (connectionRequests.has(sessionId)) throw fail(409, '当前对话已在绑定，请等待本次结果')
    if (exec.signal.aborted) throw fail(409, '已取消绑定')
    const [window] = windows
    const id = randomUUID()
    let timer, onAbort
    let binding
    try {
      binding = await new Promise((resolve, reject) => {
        connectionRequests.set(sessionId, { id, window, resolve, reject })
        onAbort = () => reject(fail(409, '已取消绑定'))
        exec.signal.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => reject(fail(409, '尚未收到工作台就绪确认。请查看当前 DSH 对话右侧“经纬知图”，完成登录或选择目标工程后再绑定。')), 25000)
        window.notify(id)
      })
    } finally {
      clearTimeout(timer); exec.signal.removeEventListener('abort', onAbort)
      connectionRequests.delete(sessionId)
    }
    if (bindings.get(sessionId) !== binding || !live(binding)) throw fail(409, '工程连接已更换，请重新绑定当前对话')
    return execute({ kind: 'inspect' }, exec)
  }
  const waiters = new Map()
  const wake = b => { for (const finish of waiters.get(b) || []) finish(); waiters.delete(b) }
  function wait(b, ms, signal) {
    if (!ms || signal?.aborted) return Promise.resolve()
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer); signal?.removeEventListener('abort', finish)
        waiters.get(b)?.delete(finish); if (!waiters.get(b)?.size) waiters.delete(b)
        resolve()
      }
      const timer = setTimeout(finish, ms)
      if (!waiters.has(b)) waiters.set(b, new Set())
      waiters.get(b).add(finish); signal?.addEventListener('abort', finish, { once: true })
    })
  }
  let disposed = false
  const live = b => !disposed && !b.peer.signal.aborted && b.expires_at * 1000 > now()
  function requireImportApprovalEnabled(operation, sessionId) {
    if (isShapefileImport(operation) && approvalPolicy?.(sessionId) === 'never') {
      throw fail(403, '文件未读取，导入未执行。' + approvalDisabled)
    }
  }
  const view = b => ({ workspace: b.workspace, sessionId: b.sessionId, clientId: b.clientId,
    bindingId: b.id, expires_at: b.expires_at, connected: live(b), approvalPolicy: approvalPolicy?.(b.sessionId) ?? 'unknown' })
  const path = b => `/api/gis/workspaces/${b.workspace}/harness`
  const upstream = (b, suffix, body, method = 'POST') => backendRequest(b.peer, path(b) + suffix,
    { method, token: b.token, body })
  const owned = (peer, data, requireLive = true) => {
    const b = bindings.get(data.sessionId)
    if (!b || b.peer.id !== peer.id || b.clientId !== data.clientId || b.workspace !== data.workspace) throw fail(409, '工程不属于当前窗口连接')
    if (requireLive && !live(b)) throw fail(409, '工程连接已失效，请核对已保存版本后重新绑定')
    return b
  }
  const active = b => [...jobs.values()].find(j => j.binding === b && !j.settled)
  const complete = (j, result, error) => {
    if (j.settled) return
    j.settled = true; j.result = result; j.error = error
    if (result?.status === 'succeeded') j.binding.project_revision = result.result?.project_revision ?? j.binding.project_revision
    wake(j.binding)
    clearTimeout(j.timer)
    j.approvalAbort?.abort()
    j.signal.removeEventListener('abort', j.onAbort)
    error ? j.reject(error) : j.resolve(result)
  }
  async function cancel(j, reason = '任务已取消，未提交的修改不会保存') {
    j.cancelReason ||= reason
    j.canceled = true
    wake(j.binding)
    j.approvalAbort?.abort()
    if (j.started) {
      const receipt = await upstream(j.binding, `/executions/${j.id}/cancel`, {})
      if (receipt.status === 'succeeded') { complete(j, receipt); return }
    }
    // A queued command has not touched the browser. An executing command must
    // acknowledge its rollback; timeout leaves a durable canceled/unknown record.
    if (!j.delivered) complete(j, undefined, fail(409, '任务已取消，未执行'))
  }
  async function handle(peer, action, data, signal) {
    if (disposed || peer.signal.aborted) throw fail(401, '连接已关闭')
    if (!data || typeof data !== 'object' || !uuid(data.clientId) || !uuid(data.workspace) || typeof data.sessionId !== 'string' || data.sessionId.length > 160) throw fail(400, '无效的工程连接参数')
    if (action === 'bind') {
      if (!sessionExists(data.sessionId)) throw fail(404, 'DSH 会话尚未就绪')
      if (!Number.isSafeInteger(data.expectedRevision) || data.expectedRevision < 0) throw fail(400, '无效工程版本')
      const previous = bindings.get(data.sessionId)
      if (acquiring.has(data.sessionId)) throw Object.assign(fail(409, '正在连接当前会话，请稍候'), { code: 'CONNECTION_PENDING' })
      if (previous && (live(previous) || active(previous))) {
        const sameOwner = previous.peer.id === peer.id && previous.workspace === data.workspace
        if (sameOwner && previous.clientId === data.clientId) return view(previous)
        // A refreshed document may resume only an idle, silent owner with the
        // same saved revision. Never steal a currently polling/executing window.
        if (sameOwner && !active(previous) && now() - previous.lastSeen > 25000 && previous.project_revision === data.expectedRevision) {
          acquiring.add(data.sessionId)
          try {
          const grant = await upstream(previous, '/heartbeat', { resume_revision: data.expectedRevision })
          previous.clientId = data.clientId; previous.expires_at = grant.expires_at; previous.lastSeen = now()
          wake(previous)
          return view(previous)
          } finally { acquiring.delete(data.sessionId) }
        }
        throw Object.assign(fail(409, sameOwner ? '正在等待原窗口释放连接；请勿在两个窗口同时操作此工程' : '此会话仍连接另一工程，请在原工作台断开后切换'), { code: sameOwner ? 'CONNECTION_PENDING' : 'CONNECTION_OCCUPIED' })
      }
      acquiring.add(data.sessionId)
      try {
        const grant = await backendRequest(peer, `/api/gis/workspaces/${data.workspace}/harness/binding`,
          { method: 'POST', body: { session_id: data.sessionId, expected_revision: data.expectedRevision, session_title: sessionTitle?.(data.sessionId) } })
        const b = { ...grant, peer, sessionId: data.sessionId, clientId: data.clientId, workspace: data.workspace, lastSeen: now() }
        bindings.set(data.sessionId, b)
        return view(b)
      } finally { acquiring.delete(data.sessionId) }
    }
    const b = owned(peer, data, !['status', 'poll'].includes(action))
    if (action === 'confirm-chat') {
      const pending = connectionRequests.get(data.sessionId)
      if (!pending || pending.window.peer.id !== peer.id || pending.id !== data.requestId) throw fail(409, '绑定请求已结束或不属于当前窗口')
      pending.resolve(b)
      return { confirmed: true }
    }
    if (action === 'status') return view(b)
    if (action === 'enable-approval') {
      if (!enableApproval) throw fail(409, '当前宿主不支持修改审批设置，请在 DSH 会话设置中选择 ask')
      await enableApproval(b.sessionId)
      const current = view(b)
      if (current.approvalPolicy !== 'ask') throw fail(409, '当前会话尚未启用审批，请检查此会话的 DSH 设置')
      return current
    }
    if (action === 'poll') {
      const waitMs = data.wait_ms ?? 0
      if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 15000) throw fail(400, '无效轮询等待期限')
      const heartbeat = !active(b)?.started && Number.isSafeInteger(b.project_revision) ? { resume_revision: b.project_revision } : {}
      const title = sessionTitle?.(b.sessionId)
      if (title) heartbeat.session_title = title
      const grant = await upstream(b, '/heartbeat', heartbeat)
      b.expires_at = grant.expires_at; b.lastSeen = now()
      if (bindings.get(b.sessionId) !== b) throw fail(409, '工程连接已更换，旧轮询不再交付任务')
      owned(peer, data)
      wake(b)
      if (!active(b) || active(b).delivered) await wait(b, waitMs, AbortSignal.any([peer.signal, ...(signal ? [signal] : [])]))
      if (signal?.aborted) throw fail(499, '浏览器轮询已关闭')
      if (bindings.get(b.sessionId) !== b) throw fail(409, '工程连接已更换，旧轮询不再交付任务')
      owned(peer, data)
      const job = active(b)
      const poll_after_ms = waitMs ? 0 : 3000
      if (!job) return { binding: view(b), job: null, poll_after_ms }
      if (job.canceled) return { binding: view(b), job: { id: job.id, canceled: true, reason: job.cancelReason }, poll_after_ms }
      // A lost HTTP response is safe to redeliver. Browser and durable begin both deduplicate.
      job.delivered = true
      return { binding: view(b), job: { id: job.id, operation: job.operation, canceled: false, progress: job.progress }, poll_after_ms }
    }
    if (action === 'release') {
      if (active(b)) throw fail(409, '请先停止任务并等待工程完成对账')
      await upstream(b, '/binding', undefined, 'DELETE')
      bindings.delete(b.sessionId)
      wake(b)
      return { released: true }
    }
    const job = jobs.get(data.executionId)
    if (!job || job.binding !== b) throw fail(404, '执行记录不属于当前连接')
    if (action === 'start') {
      if (job.canceled || job.settled) throw fail(409, '执行已结束或取消')
      if (!Number.isSafeInteger(data.expectedRevision) || data.expectedRevision < 0) throw fail(400, '无效工程版本')
      if (!job.started) requireImportApprovalEnabled(job.operation, b.sessionId)
      const receipt = await upstream(b, '/executions', { execution_id: job.id,
        expected_revision: data.expectedRevision, operation: job.operation,
        ...(typeof data.changesProject === 'boolean' ? { changes_project: data.changesProject } : {}) })
      job.started = true
      job.baseline = receipt.result?.baseline
      if (job.canceled) { await cancel(job); throw fail(409, '执行已取消') }
      return receipt
    }
    if (action === 'commit') {
      if (job.canceled) throw fail(409, '执行已取消，迟到修改不提交')
      const result = data.result
      if (job.operation.kind === 'describe' && job.operation.capabilityKind === 'command' &&
          job.operation.id === 'layer.addData' && approvalPolicy?.(b.sessionId) === 'never') {
        const value = result?.value
        const permission = value?.assessment?.permission
        if (permission?.status === 'approval_required') {
          value.assessment.permission = { ...permission, status: 'blocked', reason: approvalDisabled, blocked_reason: approvalDisabled }
          value.readiness = { ...value.readiness, status: 'blocked', reason: approvalDisabled }
        }
      }
      const receipt = await upstream(b, `/executions/${job.id}/commit`, { text: data.text, text_gzip_base64: data.text_gzip_base64, warnings: data.warnings, result })
      complete(job, receipt)
      return receipt
    }
    if (action === 'approval') {
      if (job.canceled || job.settled || !job.started || job.operation.kind !== 'command') throw fail(409, '本次执行不能申请审批')
      const review = data.review
      if (!review || typeof review.request_id !== 'string' || review.request_id.length > 160
        || (review.network !== true && review.files !== true) || typeof review.why !== 'string' || JSON.stringify(review).length > 16000) throw fail(400, '无效的原生审批请求')
      const fileImport = review.files === true
      if (fileImport) {
        if (job.operation.command !== 'layer.addData' || review.network !== false) throw fail(400, '不支持混合文件/联网权限')
        const expected = fileRequest(job.operation.params)
        if (!isDeepStrictEqual(review.details?.transfer, expected)) throw fail(400, '审批文件清单与实际命令不匹配')
        job.fileRequest = expected
      }
      // No model argument can set this state; the immutable job owns the exact call.
      const fingerprint = createHash('sha256').update(JSON.stringify(job.operation)).digest('hex')
      const identity = JSON.stringify([review, fingerprint])
      if (job.approvalIdentity) {
        if (job.approvalIdentity !== identity) throw fail(409, '审批请求已经绑定其他参数')
        return job.approvalPromise
      }
      job.approvalIdentity = identity
      const abort = new AbortController(); job.approvalAbort = abort
      const signal = AbortSignal.any([abort.signal, job.signal, b.peer.signal, AbortSignal.timeout(240000)])
      clearTimeout(job.timer)
      const reason = `经纬知图请求单次${fileImport ? '本地文件读取' : '联网'}批准：${job.operation.command}\n${review.why}\n${JSON.stringify(review.details || [])}\n${review.scope || ''}\n参数摘要 SHA-256：${fingerprint}`
      job.approvalPromise = (async () => {
        let outcome = 'unavailable'
        try {
          if (requestApproval) outcome = await requestApproval({ agent: job.agent, toolName: 'jwzt_command',
            callId: job.callId, reason, signal })
        } catch { /* An absent responder or failed audit never grants authority. */ }
        if (outcome !== 'allowed-once' || signal.aborted || !live(b) || job.canceled || job.settled) {
          const names = { rejected: '用户或会话策略拒绝', cancelled: '任务已取消', unavailable: 'DSH 审批应答器不可用' }
          const reason = signal.aborted ? '审批已超时或取消' : names[outcome] || '未获得单次批准'
          const policy = approvalPolicy?.(b.sessionId)
          const prefix = fileImport ? '文件未读取，导入未执行' : '联网未执行'
          const message = policy === 'never' && outcome === 'rejected' ? prefix + '。' + approvalDisabled : `${prefix}：${reason}。`
          await cancel(job, message)
          throw fail(403, message)
        }
        job.approved = true
        job.timer = setTimeout(() => {
          void cancel(job, '批准后的执行超时，正在核对结果；不会自动重放').finally(() => complete(job, undefined, fail(409, '批准后的执行未确认，不自动重放'))).catch(() => undefined)
        }, job.operation.command === 'raster.addDem' ? 1260000 : 120000)
        return { allowed: true, request_id: review.request_id, fingerprint }
      })()
      return job.approvalPromise
    }
    if (action === 'file-import') {
      if (!job.approved || !job.fileRequest || job.canceled || job.settled || !job.started || job.operation.command !== 'layer.addData' || !live(b)) throw fail(403, '文件读取需要当前执行的单次批准')
      if (job.fileConsumed) throw fail(409, '本次文件已经取用，不自动重读')
      job.fileConsumed = true
      const signal = AbortSignal.any([job.signal, b.peer.signal, job.approvalAbort.signal, AbortSignal.timeout(60000)])
      const result = await readImport(job.operation.params, signal)
      if (signal.aborted || job.canceled || job.settled || !live(b)) throw fail(409, '文件读取已取消或连接失效，数据未交付')
      job.fileManifest = result.manifest
      return result
    }
    if (action === 'dem-asset') {
      if (!job.approved || job.canceled || job.settled || !job.started || job.operation.command !== 'raster.addDem') throw fail(403, 'DEM 下载需要当前执行的单次批准')
      const urls = job.operation.params?.urls
      const index = data.index
      if (!Array.isArray(urls) || urls.length > 4 || !Number.isInteger(index) || index < 0 || index >= urls.length) throw fail(400, 'DEM 资产编号无效')
      let address = urls[index]
      if (typeof address !== 'string') throw fail(400, 'DEM 资产地址无效')
      address = address.replace(/^s3:\/\/(copernicus-dem-(?:30|90)m)\//, 'https://$1.s3.amazonaws.com/')
      const url = new URL(address)
      if (url.protocol !== 'https:' || !['copernicus-dem-30m.s3.amazonaws.com', 'copernicus-dem-90m.s3.amazonaws.com'].includes(url.hostname)
        || url.port || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('.tif')) throw fail(400, '自动 DEM 下载仅支持公开 Copernicus GeoTIFF；不是通用网络代理')
      job.assets ||= new Set()
      if (job.assets.has(index)) throw fail(409, '此 DEM 资产已经取用；失败或取消后不自动重放')
      job.assets.add(index)
      const signal = AbortSignal.any([job.signal, b.peer.signal, job.approvalAbort.signal, AbortSignal.timeout(600000)])
      let response
      try { response = await fetchAsset(url, { redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal }) }
      catch { throw fail(signal.aborted ? 504 : 502, job.canceled ? job.cancelReason : 'DEM 下载阶段连接资源服务器失败或超时；单次审批已通过，本次未导入') }
      if (!response.ok) throw fail(502, `DEM 下载失败（HTTP ${response.status}）`)
      let bytes, received = 0, lastProgress = 0
      const declared = Number(response.headers.get('content-length'))
      try {
        bytes = await readDemAsset(url, response, fetchAsset, signal, count => {
          received += count
          if (now() - lastProgress >= 1000) { lastProgress = now(); job.progress = `正在下载 DEM ${index + 1}/${urls.length} · ${(received / 1048576).toFixed(1)}${declared ? '/' + (declared / 1048576).toFixed(1) : ''} MiB；完成前不提交工程`; wake(b) }
          job.assetBytes = (job.assetBytes || 0) + count
          if (job.assetBytes > 192 * 1024 * 1024) throw fail(413, 'DEM 下载超过合计预算')
        })
      } catch (error) {
        if (error.status) throw error
        throw fail(signal.aborted ? 504 : 502, job.canceled ? job.cancelReason : `DEM 下载阶段失败：${signal.aborted ? '传输超时' : error.message}；单次审批已通过，本次未导入`)
      }
      if (signal.aborted || job.canceled || job.settled || !live(b)) throw fail(409, 'DEM 取数期间执行已取消，未交付')
      return bytes
    }
    if (action === 'export') {
      if (job.canceled || job.operation.kind !== 'export') throw fail(409, '此执行不能导出，或已取消')
      const receipt = await upstream(b, `/executions/${job.id}/export`, { data_base64: data.data_base64, filename: data.filename })
      complete(job, receipt)
      return receipt
    }
    if (action === 'receipt') return upstream(b, `/executions/${job.id}`, undefined, 'GET')
    if (action === 'failed') {
      job.approvalAbort?.abort()
      if (job.started) {
        const receipt = await upstream(b, `/executions/${job.id}/cancel`, {})
        if (receipt.status === 'succeeded') { complete(job, receipt); return receipt }
      }
      return { status: 'canceled' }
    }
    if (action === 'settled') {
      // The browser sends this only after rollback has finished. Tool promises
      // must not settle while their owned rollback is still running.
      if (job.started) {
        const receipt = await upstream(b, `/executions/${job.id}`, undefined, 'GET')
        if (receipt.status === 'succeeded') { complete(job, receipt); return receipt }
        if (receipt.status === 'running') throw fail(409, '执行尚未取消，不能确认结束')
      }
      const message = typeof data.error === 'string' ? data.error.slice(0, 2000) : '浏览器执行未完成'
      const baseline = job.baseline ? ` 已保留修改前版本「${job.baseline.name}」（修订 ${job.baseline.project_revision ?? job.baseline.revision}）；此版本不是修改成功的证明。` : ''
      complete(job, undefined, fail(409, message + baseline))
      return { status: 'canceled' }
    }
    throw fail(404, '未知连接操作')
  }
  async function execute(operation, exec) {
    const sessionId = exec.agent?.session?.id
    if (!sessionId || !exec.callId) throw fail(409, 'GIS 工具必须由已绑定的 DSH 会话调用')
    const b = bindings.get(sessionId)
    if (!b) throw fail(409, '当前对话尚未连接工程，请用 jwzt_connect 打开本对话的经纬知图并绑定')
    // A tool arriving while an idle window wakes waits for its authenticated
    // heartbeat. This is bounded admission waiting, not task replay or renewal.
    if (!live(b) && !disposed && !b.peer.signal.aborted && !exec.signal.aborted) {
      await wait(b, 25000, AbortSignal.any([b.peer.signal, exec.signal]))
    }
    if (bindings.get(sessionId) !== b || !live(b)) throw fail(409, '工程连接尚未恢复，本次操作未执行；请用 jwzt_connect 重新绑定并读取当前工程')
    if (exec.signal.aborted) throw fail(409, '任务已取消')
    const id = executionId(sessionId, exec.callId)
    const previous = jobs.get(id)
    if (previous) {
      if (previous.binding !== b || JSON.stringify(previous.operation) !== JSON.stringify(operation)) throw fail(409, '执行编号已用于其他参数或连接')
      return previous.promise
    }
    if (active(b)) throw fail(409, '已有 GIS 操作正在执行，请等待实际回执后继续')
    requireImportApprovalEnabled(operation, sessionId)
    const job = { id, binding: b, operation: structuredClone(operation), signal: exec.signal,
      agent: exec.agent, callId: exec.callId,
      started: false, delivered: false, canceled: false, settled: false }
    job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject })
    job.onAbort = () => { void cancel(job).catch(() => { job.canceled = true }) }
    job.timer = setTimeout(() => {
      void cancel(job).finally(() => complete(job, undefined, fail(409, '执行结果未确认；请在工作台核对工程与回执，不能自动重放'))).catch(() => undefined)
    }, 120000)
    jobs.set(id, job)
    wake(b)
    exec.signal.addEventListener('abort', job.onAbort, { once: true })
    if (exec.signal.aborted) job.onAbort()
    return job.promise
  }
  return { handle, execute, watchChat, connect,
    hasPeerBinding(peer) { return [...bindings.values()].some(b => b.peer.id === peer.id && (live(b) || active(b))) },
    tokenFor(peer, workspace, clientId) {
      const b = [...bindings.values()].find(b => b.peer.id === peer.id && b.workspace === workspace && b.clientId === clientId && live(b))
      return b?.token
    },
    dispose() { disposed = true; for (const p of connectionRequests.values()) p.reject(fail(409, '工作台已关闭')); chatWindows.clear(); for (const b of waiters.keys()) wake(b); for (const j of jobs.values()) if (!j.settled) { void cancel(j).catch(() => undefined); complete(j, undefined, fail(409, '宿主已关闭，执行结果需要核对')) }; bindings.clear() },
  }
}
