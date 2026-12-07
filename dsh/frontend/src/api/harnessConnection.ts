import { HARNESS_CLIENT } from './deployment'
import type { createNativeGISHost } from './nativeGISHost'

type Host = ReturnType<typeof createNativeGISHost>
export type HarnessState = { phase: 'idle' | 'binding' | 'bound' | 'running' | 'reconnecting' | 'lost'; message: string; approvalPolicy?: string }

/** The DSH tab supplies identity; only the fixed authenticated Host can grant authority. */
export function connectHarness(host: Host, update: (state: HarnessState) => void) {
  let sessionId = '', pendingSession = '', disposed = false, bound = false, polling = false, executing = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0, manualDisconnect = false, hostActive = true
  let bindingWaiting = false, retryPaused = false, retrySince = 0
  let binding: Promise<void> | undefined, releasing: Promise<void> | undefined
  let approvalPolicy = 'unknown'
  let chatRequest: string | undefined
  let epoch = 0
  const lifetime = new AbortController()
  type Job = Parameters<Host['harnessExecute']>[0] & { canceled?: boolean; reason?: string; progress?: string }
  let currentJob: string | undefined, waitingJob: Job | undefined
  const handled = new Set<string>()
  const post = (data: object) => window.parent.postMessage({ jwzt: 'workbench-state', ...data }, location.origin)
  const state = (phase: HarnessState['phase'], message: string) => {
    if (disposed) return
    update({ phase, message, approvalPolicy }); post({ phase, message, approvalPolicy, workspace: host.workspace })
  }
  async function control(action: string, data: Record<string, unknown> = {}, signal?: AbortSignal, binary = false) {
    const response = await fetch(`/jwzt/control/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, sessionId, workspace: host.workspace, clientId: HARNESS_CLIENT }), signal })
    if (binary && response.ok) return new Uint8Array(await response.arrayBuffer())
    const result = await response.json().catch(error => { if (response.ok) throw error; return {} })
    if (!response.ok) throw Object.assign(new Error(result.detail || `工程连接失败（${response.status}）`), { status: response.status, code: result.code })
    return result
  }
  async function confirmChat() {
    if (!chatRequest || !bound || !hostActive || disposed) return
    const requestId = chatRequest
    chatRequest = undefined
    // A canceled chat request can expire even though the normal browser binding is healthy.
    await control('confirm-chat', { requestId }, lifetime.signal).catch(() => undefined)
  }
  function dispatch() {
    if (!waitingJob || executing || releasing || !bound || disposed) return
    const job = waitingJob; waitingJob = undefined
    handled.add(job.id); executing = true; currentJob = job.id
    state('running', 'DSH 正在执行；完成后保存工程并返回实际结果')
    void host.harnessExecute(job, control).then(() => {
      if (bound) state('bound', 'DSH 已连接此工程 · 操作结果已保存')
    }).catch(async error => {
      if (host.harnessBlocked()) { bound = false; state('lost', `执行结果需要核对：${error.message}`) }
      else if ((error as { harnessSettled?: boolean }).harnessSettled) { if (bound) state('bound', `本次操作未提交，工程可继续使用：${error.message}`) }
      else if (bound && !disposed) {
        // flush/snapshot can fail before the host's transaction catch is entered.
        // Settle that queued job as well; never leave the model waiting 120s.
        try {
          await control('failed', { executionId: job.id, error: error.message })
          await control('settled', { executionId: job.id, error: error.message })
          state('bound', `本次操作未完成：${error.message}`)
        } catch {
          bound = false; host.harnessFreeze(); state('lost', `执行结果需要核对：${error.message}`)
        }
      }
    }).finally(async () => {
      executing = false; currentJob = undefined
      if (!hostActive && !waitingJob) {
        try { await release(false) } catch (error) { state('reconnecting', (error as Error).message) }
      } else if (pendingSession) {
        const next = pendingSession; pendingSession = ''
        void receive({ origin: location.origin, source: window.parent, data: { jwzt: 'session-context', sessionId: next } } as MessageEvent)
      } else dispatch()
    })
  }
  async function poll() {
    if (disposed || !bound || polling || releasing) return
    const generation = epoch
    polling = true
    let delay = 3000
    try {
      const { job, poll_after_ms, binding: current } = await control('poll', { wait_ms: failures ? 0 : 15000 }, AbortSignal.any([lifetime.signal, AbortSignal.timeout(25000)]))
      if (disposed || !bound || releasing || generation !== epoch) return
      if (current?.approvalPolicy && current.approvalPolicy !== approvalPolicy) { approvalPolicy = current.approvalPolicy; state(executing ? 'running' : 'bound', executing ? 'DSH 正在执行' : '当前 DSH 会话已自动连接此工程') }
      delay = failures || poll_after_ms === 0 ? 0 : 3000
      if (failures) state(executing ? 'running' : 'bound', executing ? '连接已恢复，正在核对本次执行' : '连接已自动恢复')
      failures = 0
      if (job?.progress && job.id === currentJob && executing && !job.canceled) state('running', job.progress)
      if (job && !job.canceled && !handled.has(job.id)) {
        waitingJob = job; dispatch()
      } else if (job?.canceled && job.id === currentJob) {
        host.harnessCancel(job.reason)
      } else if (job?.canceled) {
        if (waitingJob?.id === job.id) waitingJob = undefined
        handled.add(job.id)
        await control('failed', { executionId: job.id, error: '任务已取消，浏览器未执行' })
        await control('settled', { executionId: job.id, error: '任务已取消，浏览器未执行' })
      }
    } catch (error) {
      if (disposed || !bound || releasing || generation !== epoch) return
      const status = (error as { status?: number }).status
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        bound = false
        if (executing || waitingJob || host.harnessBlocked()) {
          host.harnessFreeze()
          state('lost', `已暂停同步：${(error as Error).message}。重连前先核对云端版本。`)
        } else {
          state('idle', `${(error as Error).message}。可在当前对话发送“绑定会话”，或点击绑定当前会话。`)
        }
      } else {
        failures++
        delay = failures === 1 ? 0 : Math.min(10000, failures * 1000)
        state('reconnecting', '连接暂时中断，正在自动重试；不会重复执行修改')
      }
    } finally {
      polling = false
      if (!disposed && bound) {
        if (delay === 0) queueMicrotask(() => void poll())
        else timer = setTimeout(() => void poll(), delay)
      }
    }
  }
  function release(manual = true): Promise<void> {
    if (releasing) return releasing
    if (executing) return Promise.reject(new Error('请先停止 DSH 任务并等待结果核对'))
    if (manual) { manualDisconnect = true; chatRequest = undefined }
    if (!bound) return Promise.resolve()
    releasing = (async () => {
      await host.flush()
      await control('release')
      bound = false; epoch++; waitingJob = undefined; clearTimeout(timer)
      state('idle', manual ? '已主动断开连接；点击连接后恢复对话操作' : '已释放工程连接，返回此对话时自动连接')
      window.parent.postMessage({ jwzt: 'workbench-released', sessionId }, location.origin)
    })().finally(() => { releasing = undefined; if (bound && !disposed) void poll() })
    return releasing
  }
  function bind(retry = false): Promise<void> {
    if (binding) return binding
    if (releasing) return releasing.then(() => bind(retry))
    if (!hostActive || (!retry && (bindingWaiting || retryPaused))) return Promise.resolve()
    if (bound || executing || disposed || !sessionId || manualDisconnect) return Promise.resolve()
    if (host.connectionReady && !host.connectionReady()) {
      state('binding', '正在恢复工程，完成后自动连接当前会话…')
      clearTimeout(timer); timer = setTimeout(() => void bind(), 1000)
      return Promise.resolve()
    }
    binding = (async () => {
      if (!bindingWaiting) state('binding', '正在自动连接当前 DSH 会话…')
      try {
        const response = await fetch('/jwzt/api/gis/status')
        const status = await response.json()
        if (!response.ok || status.harness_protocol !== 1 || !status.harness_ready) throw new Error('后端尚未安装匹配的 Harness 引擎，请更新配套服务')
        await host.flush()
        await host.harnessRefreshSaved()
        if (disposed || !hostActive) return
        const grant = await control('bind', { expectedRevision: host.revision() })
        if (disposed) return
        approvalPolicy = grant.approvalPolicy || 'unknown'
        bound = true; epoch++; bindingWaiting = false; retryPaused = false; clearTimeout(timer)
        if (!hostActive) { await release(false); return }
        state('bound', '当前 DSH 会话已自动连接此工程')
        void poll()
        if (chatRequest) await confirmChat()
      } catch (error) {
        if (disposed) return
        // A restarted plugin has no in-memory lease, but the backend keeps
        // the old grant until expiry. Retry acquisition; never revoke its owner.
        const previousLease = (error as { status?: number }).status === 409 &&
          (error as Error).message === '工程已有有效授权，请先在原会话解除，或等待连接到期'
        if ((error as { code?: string }).code === 'CONNECTION_PENDING' || previousLease) {
          if (!bindingWaiting) retrySince = Date.now()
          bindingWaiting = true
          if (Date.now() - retrySince >= 65000) {
            bindingWaiting = false; retryPaused = true
            state('idle', '原连接仍在使用此工程，自动连接已暂停；原会话释放后会自动继续，也可稍后点击连接重试')
            return
          }
          state('reconnecting', previousLease ? '正在等待原连接结束，将自动连接；其他窗口仍在使用时不会抢占' : (error as Error).message)
          clearTimeout(timer); timer = setTimeout(() => void bind(true), 3000)
        } else { bindingWaiting = false; state('idle', (error as Error).message) }
      }
    })().finally(() => { binding = undefined })
    return binding
  }
  async function receive(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== window.parent || disposed) return
    const data = event.data
    if (data?.jwzt === 'session-context') {
      if (typeof data.sessionId !== 'string' || !data.sessionId) return
      hostActive = data.active !== false
      if (!hostActive) {
        chatRequest = undefined
        if (!bound) clearTimeout(timer)
        bindingWaiting = false; retryPaused = false
        if (bound && !executing) { try { await release(false) } catch (error) { state('lost', (error as Error).message) } }
        return
      }
      if (data.resume === true && !bound) { bindingWaiting = false; retryPaused = false; clearTimeout(timer) }
      if (sessionId && sessionId !== data.sessionId && (bound || executing)) {
        if (executing) { pendingSession = data.sessionId; state('running', '正在完成原会话任务；完成后可切换会话'); return }
        try { await release(false) } catch (error) { state('lost', (error as Error).message); return }
      }
      if (sessionId !== data.sessionId) { chatRequest = undefined; manualDisconnect = false; bindingWaiting = false; retryPaused = false; clearTimeout(timer) }
      sessionId = data.sessionId
      await bind()
    }
    if (data?.jwzt !== 'workbench-action' || !sessionId) return
    try {
      if (data.action === 'release') await release()
      else if (data.action === 'bind' || data.action === 'connect-chat') {
        if (data.action === 'connect-chat') {
          if (!hostActive || typeof data.requestId !== 'string') return
          window.parent.postMessage({ jwzt: 'chat-connect-received', requestId: data.requestId }, location.origin)
          if (executing || waitingJob) throw new Error('请等待当前 GIS 操作完成后再绑定')
          if (host.harnessBlocked()) throw new Error('上次执行结果尚未确认，请先在工作台重试核对')
          chatRequest = data.requestId
          if (bound) {
            const status = await control('status')
            if (status.connected) { await confirmChat(); return }
            bound = false; epoch++
          }
        }
        if (bound) return
        manualDisconnect = false; bindingWaiting = false; retryPaused = false; clearTimeout(timer)
        await bind()
      } else if (data.action === 'recover') {
        if (executing) throw new Error('请等待引擎当前操作结束')
        if (!await host.harnessReconcile()) throw new Error('无法自动确认本机状态。请先下载备份；只有明确放弃未保存修改时才使用云端版本。')
        manualDisconnect = false; bound = false; await bind()
      } else if (data.action === 'enable-approval') {
        if (!bound) { state('idle', '请先绑定当前会话，再启用审批提示'); return }
        const grant = await control('enable-approval'); approvalPolicy = grant.approvalPolicy
        state(bound ? 'bound' : 'idle', '当前会话已启用审批提示；本地文件读取和联网仍需单次允许')
      } else if (data.action === 'discard-local') {
        if (executing) throw Error('请先等待当前操作结束')
        if (!window.confirm('此操作将放弃本机未保存修改，使用云端已保存工程。建议先下载工程备份。确认继续？')) return
        await host.reloadSaved(); manualDisconnect = false; bound = false; await bind()
      }
    } catch (error) { state(bound ? 'bound' : data.action === 'recover' ? 'lost' : 'idle', (error as Error).message) }
  }
  let messages = Promise.resolve()
  const enqueue = (work: () => Promise<void>) => { const next = messages.then(work); messages = next.catch(() => undefined); return next }
  const listener = (event: MessageEvent) => enqueue(() => receive(event))
  window.addEventListener('message', listener)
  post({ phase: 'idle', message: '正在等待当前 DSH 会话，工程就绪后自动连接', workspace: host.workspace })
  window.parent.postMessage({ jwzt: 'workbench-ready' }, location.origin)
  return { release,
    resumeAuth: () => enqueue(async () => {
      if (disposed || manualDisconnect || !hostActive || bound || executing) return
      if (host.harnessBlocked()) { state('lost', '登录已恢复；执行结果仍需核对，请点击“重试核对”，不会自动重放修改'); return }
      bindingWaiting = false; retryPaused = false; clearTimeout(timer)
      await bind()
    }),
    dispose() { disposed = true; epoch++; waitingJob = undefined; lifetime.abort(); clearTimeout(timer); window.removeEventListener('message', listener) } }
}
