import { digest, projectKey } from './store.js'

/** Only the authenticated host owner UI can drive this broker; models get typed tools. */
export function createControl({ store, sessionExists, approval, keyFor = projectKey, commandTool = 'jwzt_local_command', now = Date.now, timeout = 180000 }) {
  const bindings = new Map(), jobs = new Map(), bindingTails = new Map()
  let disposed = false
  const live = b => b && !b.retired && !b.peer.signal.aborted && now() - b.seen < 20000
  const active = b => [...jobs.values()].find(j => j.binding === b && !j.settled)
  function owned(peer, data) {
    const b = bindings.get(data.sessionId)
    if (!b || b.retired || b.peer.signal.aborted || b.peer.id !== peer.id || b.clientId !== data.clientId) throw Error('当前工作台连接已变化，请等待自动恢复')
    b.seen = now(); return b
  }
  function finish(j, receipt, error) {
    if (j.settled) return
    j.settled = true; clearTimeout(j.timer); j.signal.removeEventListener('abort', j.cancel)
    jobs.delete(j.id)
    j.approvalAbort.abort(); error ? j.reject(error) : j.resolve(receipt)
  }
  function cancel(j) { j.canceled = true; j.approvalAbort.abort() }
  const check = j => { if (j.canceled || j.settled || j.signal.aborted || disposed) throw Error('任务已取消，未提交修改') }
  async function retire(b) {
    b.retired = true
    const j = active(b)
    if (j) {
      cancel(j)
      const receipt = await store.fail(b.key, j.id, '工作台已关闭或连接已过期')
      finish(j, receipt, receipt.status === 'succeeded' ? null : Error(receipt.error))
    }
    if (bindings.get(b.sessionId) === b) bindings.delete(b.sessionId)
  }
  async function handle(peer, action, data) {
    if (disposed || peer.signal.aborted || !data || typeof data.sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(data.clientId)) throw Error('本地连接参数无效')
    if (action === 'bind') {
      const previous = bindingTails.get(data.sessionId) || Promise.resolve()
      const next = previous.catch(() => {}).then(async () => {
        if (!sessionExists(data.sessionId) || disposed) throw Error('会话尚未就绪')
        let old = bindings.get(data.sessionId)
        if (old && (old.retired || old.peer.signal.aborted || old.peer.id !== peer.id || old.clientId !== data.clientId)) {
          if (live(old)) throw Error('同一会话已有工作台，正在等待原窗口释放；不会覆盖它的工程')
          await retire(old)
          old = undefined
        }
        const key = keyFor(data.sessionId)
        if (!old || !active(old)) await store.recover(key)
        const b = old && (live(old) || active(old)) ? old : {sessionId:data.sessionId,clientId:data.clientId,key,peer}
        b.seen = now(); bindings.set(data.sessionId,b)
        return {key,project:await store.load(key)}
      })
      bindingTails.set(data.sessionId,next)
      try { return await next } finally { if (bindingTails.get(data.sessionId)===next) bindingTails.delete(data.sessionId) }
    }
    const b = owned(peer, data), j = active(b)
    if (action === 'poll') return { job: j && !j.persisting ? { id: j.id, operation: j.operation, canceled: j.canceled } : null }
    if (action === 'load') return store.load(b.key)
    if (action === 'save') {
      if (j?.started) throw Error('工具正在执行，手动保存稍后继续')
      return store.save(b.key, data.revision, data.text, data.name)
    }
    if (action === 'draft-base') return {text:await store.recoveryText(b.key,data.hash)}
    if (action === 'versions') return { versions: await store.versions(b.key) }
    if (action === 'diff') return store.diff(b.key, data.before, data.after)
    if (action === 'export-history') return store.exportHistory(b.key)
    if (action === 'manual-export') {
      if (j) throw Error('工具正在执行，请等待完成')
      const file = await store.export(b.key,data.format,data.data)
      if (data.revision !== undefined) await store.recordExport(b.key,data.revision,file)
      return file
    }
    if (action === 'release') {
      await retire(b)
      return { released: true }
    }
    if (!j || j.id !== data.executionId) {
      const receipt = await store.receipt(b.key, data.executionId)
      if (receipt && ['commit', 'observe', 'fail'].includes(action)) return receipt
      throw Error('执行已结束或不属于当前工作台')
    }
    if (action === 'start') {
      check(j)
      const result = await store.begin(b.key, data.revision, j.id, j.operation, data.modifying !== false)
      j.started = true; j.revision = data.revision; return result
    }
    if (action === 'approval') {
      check(j)
      if (!j.started || j.operation.kind !== 'command' || !data.review?.network || typeof data.review.request_id !== 'string' || JSON.stringify(data.review).length > 20000) throw Error('无效审批请求')
      if (!j.review) j.review = JSON.stringify(data.review)
      if (j.review !== JSON.stringify(data.review)) throw Error('不能替换本次审批请求')
      if (!j.approving) j.approving = (async () => {
        const signal = AbortSignal.any([j.signal, j.approvalAbort.signal, AbortSignal.timeout(120000)])
        const outcome = await approval({ agent: j.agent, toolName: commandTool, callId: j.callId,
          reason: `${data.review.what}\n${data.review.why}\n${JSON.stringify(data.review.details)}\n仅批准本次命令与参数。`, signal })
        check(j)
        if (outcome !== 'allowed-once') throw Error('联网未执行：未取得宿主的单次批准（请检查审批卡片或会话策略）')
        return { allowed: true, request_id: data.review.request_id }
      })()
      return j.approving
    }
    if (action === 'export') { check(j); if (j.operation.kind !== 'export') throw Error('不是导出操作'); return store.export(b.key, j.operation.format, data.data) }
    if (action === 'observe') {
      check(j)
      if (!j.started || !['inspect','discover','describe','diff','versions'].includes(j.operation.kind)) throw Error('该操作不能作为只读查询提交')
      const receipt = await store.observe(b.key, j.revision, j.id, j.operation, data.observed, () => check(j))
      finish(j, receipt); return receipt
    }
    if (action === 'commit') {
      check(j)
      const receipt = await store.commit(b.key, j.revision, j.id, j.operation, data.text, data.observed, () => check(j))
      finish(j, receipt); return receipt
    }
    if (action === 'fail') {
      const receipt = await store.fail(b.key, j.id, data.error)
      finish(j, receipt, receipt.status === 'succeeded' ? null : Error(receipt.error)); return receipt
    }
    throw Error('未知本地操作')
  }
  async function execute(operation, exec, queued) {
    const session = exec.agent?.session?.id, b = bindings.get(session)
    if (!live(b)) throw Error('请在当前会话打开经纬知图工作台，等待工作台就绪；不需要登录或绑定')
    if (!exec.callId || exec.signal.aborted) throw Error('工具执行已取消')
    if (operation.command === 'raster.addDem') throw Error('本地体验版未包含服务端 DEM 下载加工。请在工作台导入本地 GeoTIFF 后计算；普通栅格工具可用。')
    const id = digest(JSON.stringify([session, exec.callId])), hash = digest(JSON.stringify(operation))
    const past = jobs.get(id)
    if (past) { if (past.hash !== hash) throw Error('同一调用编号不能替换参数'); return past.promise }
    const saved = await store.receipt(b.key, id)
    const concurrent = jobs.get(id)
    if (concurrent) { if (concurrent.hash !== hash) throw Error('同一调用编号不能替换参数'); return concurrent.promise }
    if (saved) { if (saved.operation_hash !== hash || saved.status !== 'succeeded') throw Error('该调用已有未成功记录，不自动重放'); return saved }
    if (bindings.get(session) !== b || !live(b)) throw Error('工作台连接已变化')
    if (active(b)) throw Error('已有 GIS 操作进行中，请等待实际结果')
    const j = { id, hash, binding: b, operation: structuredClone(operation), agent: exec.agent, callId: exec.callId,
      signal: exec.signal, approvalAbort: new AbortController(), settled: false, canceled: false }
    j.promise = new Promise((resolve, reject) => { j.resolve = resolve; j.reject = reject })
    // The host may dispose while the queued receipt is still being written.
    void j.promise.catch(() => {})
    j.cancel = () => cancel(j); exec.signal.addEventListener('abort', j.cancel, { once: true })
    j.timer = setTimeout(() => { cancel(j); void store.fail(b.key,id,'执行超时，未提交').then(r=>finish(j,r,r.status==='succeeded'?null:Error(r.error)),e=>finish(j,null,e)) }, timeout)
    jobs.set(id,j)
    if (operation.kind === 'export') {
      j.persisting = true
      try { await store.queueExport(b.key,id,hash); if (!j.settled) queued?.(id) }
      catch (e) { finish(j,null,e) }
      finally { j.persisting = false }
    }
    return j.promise
  }
  return { handle, execute,
    binding(session) { const b = bindings.get(session); return live(b) ? b : undefined },
    async exportStatus(session, id) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw Error('导出编号无效')
      const job = jobs.get(id)
      const receipt = await store.receipt(keyFor(session), id)
      if (receipt?.operation_kind === 'export') return {...receipt, execution_id:id}
      if (job?.binding.sessionId === session && job.operation.kind === 'export') {
        return {execution_id:id, status:job.settled ? 'unknown' : job.started ? 'running' : 'queued'}
      }
      throw Error('本会话没有此导出记录')
    },
    dispose() { disposed = true; for (const j of jobs.values()) { cancel(j); finish(j, null, Error('经纬知图插件已关闭')) } bindings.clear() } }
}
