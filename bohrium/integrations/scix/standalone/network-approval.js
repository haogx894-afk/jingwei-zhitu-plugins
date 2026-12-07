const closed = '当前玻尔科学空间会话关闭了逐次审批（never），不会弹出联网审批卡。可在启用逐次审批（ask）的会话重新发起，或从工程菜单导入本地文件'
const unavailable = '玻尔科学空间当前没有可用的审批应答器。请在本地对话打开经纬知图后重试，或在工作台导入已有文件'
const prompt = '请在玻尔科学空间当前对话的审批卡中点击“允许这一次”，仅对本次命令和参数生效'

export function networkPolicy(approval, session) {
  if (!session || typeof approval?.request !== 'function') return {mode:'unavailable',hint:unavailable}
  if (approval.effectivePolicy?.(session) === 'never') return {mode:'never',hint:closed}
  return {mode:'ask',hint:prompt}
}

export async function requestNetwork(approval, request) {
  const policy=networkPolicy(approval,request.agent?.session)
  if (policy.mode==='unavailable') throw Error('联网未执行：'+policy.hint)
  let outcome
  try {
    // Keep the host's approval/asked and approval/decided audit even under never.
    outcome=await approval.request({...request,reason:'玻尔科学空间联网请求\n'+request.reason})
  } catch { outcome='unavailable' }
  if (request.signal.aborted || outcome==='cancelled') {
    throw Error(request.signal.reason?.name==='TimeoutError'
      ? '联网未执行：玻尔科学空间审批已超时，可重新发起请求'
      : '联网未执行：玻尔科学空间已取消本次请求')
  }
  if (outcome==='allowed-once') return outcome
  if (outcome==='rejected' && policy.mode==='never') throw Error('联网未执行：'+closed)
  if (outcome==='rejected') throw Error('联网未执行：玻尔科学空间拒绝了本次请求。需要时可重新发起并在当前对话中批准')
  throw Error('联网未执行：'+unavailable)
}

// Overlay the current session's policy on engine-authored declarations only.
// Project labels, skill texts and returned STAC items are user/data content.
export function describeNetwork(value, policy) {
  const permission=value.assessment?.permission
  if (permission && value.readiness?.runtime==='blocked') {
    const reason=value.assessment.runtimeReason || permission.reason
    permission.status='blocked'
    permission.reason=reason
    value.readiness={...value.readiness,status:'blocked',permission:'blocked',reason}
    for (const declaration of [value.detail?.permission,permission.declaration]) {
      if (declaration) declaration.approval=reason
    }
    return
  }
  for (const declaration of [value.detail?.permission,permission?.declaration]) {
    if (declaration?.network) declaration.approval=policy.hint
  }
  if (permission?.declaration?.network && permission.status==='approval_required') {
    value.host_approval={host:'玻尔科学空间',policy:policy.mode,reason:policy.hint}
    permission.reason=policy.hint
    if (policy.mode!=='ask') {
      permission.status='blocked'
      value.readiness={...value.readiness,status:'blocked',permission:'blocked',reason:policy.hint}
    }
  }
}
