/* DSH's documented lazy client module format; uses the host's React instance. */
window.__ModuleLoader__.load({
  id: '@jwzt/dsh-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const id = '@jwzt/dsh-workbench'
    // One coordinator per DSH window. Retained off-screen sessions must yield
    // only when another GIS tab in this window becomes visible.
    const contexts = new Set()
    const connectActions = new Set()
    let requested
    let selectedSession
    const notifyContexts = resume => { for (const notify of contexts) notify(resume) }
    const selectSession = session => { if (selectedSession !== session) { selectedSession = session; notifyContexts(false) } }

    function Workbench({ sessionId, inputActions, useTabInfo }) {
      const frame = React.useRef(null)
      const tabInfo = useTabInfo()
      const visible = tabInfo.tab.visible
      const [draft, setDraft] = React.useState('')
      const [state, setState] = React.useState({ phase: 'idle', message: '工程就绪后自动连接当前 DSH 会话', ready: false })
      const context = (resume = false) => frame.current?.contentWindow?.postMessage({ jwzt: 'session-context', sessionId, active: selectedSession === sessionId, resume }, location.origin)
      const deliver = () => {
        if (!requested || requested.expires < Date.now() || requested.session !== sessionId || selectedSession !== sessionId) return
        context()
        frame.current?.contentWindow?.postMessage({ jwzt: 'workbench-action', action: 'connect-chat', requestId: requested.id }, location.origin)
      }
      React.useEffect(() => { if (visible) selectSession(sessionId) }, [visible, sessionId])
      React.useEffect(() => {
        const receive = event => {
          if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return
          if (event.data?.jwzt === 'workbench-ready') { context(); deliver() }
          if (event.data?.jwzt === 'chat-connect-received' && requested?.id === event.data.requestId) requested = undefined
          if (event.data?.jwzt === 'workbench-released') notifyContexts(true)
          if (event.data?.jwzt === 'workbench-state') setState({ ...event.data, ready: true })
          if (event.data?.jwzt === 'focus-chat') setState(s => ({ ...s, message: '请使用左侧 DSH 对话；全屏时先退出全屏工作台' }))
          if (event.data?.jwzt === 'draft-request' && typeof event.data.text === 'string' && event.data.text.length <= 20000) {
            const text = event.data.text
            const inserted = inputActions?.captureInsertion && inputActions?.insertText?.(text, inputActions.captureInsertion())
            if (!inserted) setDraft(text)
            setState(s => ({ ...s, message: inserted ? '任务已放入 DSH 输入框，请检查后发送' : '任务草稿已准备好，可复制到 DSH 对话后发送' }))
          }
        }
        contexts.add(context); connectActions.add(deliver); window.addEventListener('message', receive); context()
        return () => { contexts.delete(context); connectActions.delete(deliver); window.removeEventListener('message', receive) }
      }, [sessionId, inputActions])
      const action = value => frame.current?.contentWindow?.postMessage({ jwzt: 'workbench-action', action: value }, location.origin)
      return h('section', { 'aria-label': '经纬知图完整工作台', style: { height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 } },
        h('div', { style: { padding: '8px 12px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #ccd3df' } },
          h('span', { role: 'status', style: { flex: 1 } }, state.message),
          h('button', { type: 'button', disabled: !state.ready || ['running', 'binding', 'reconnecting'].includes(state.phase),
            onClick: () => action(state.phase === 'bound' ? 'release' : state.phase === 'lost' ? 'recover' : 'bind'),
            style: { padding: '6px 10px', border: '1px solid #6683bc', borderRadius: 5, whiteSpace: 'nowrap' } },
            state.phase === 'bound' ? '解除绑定' : state.phase === 'lost' ? '重试核对' : state.phase === 'running' ? '执行中' : state.phase === 'reconnecting' ? '正在恢复连接' : state.phase === 'binding' ? '正在连接' : '绑定当前会话')),
        state.approvalPolicy === 'never' && state.phase === 'bound' && h('div', { style: { padding: '6px 12px', fontSize: 12 } },
          h('span', null, '当前会话关闭了审批提示，导入本地文件和联网下载会被拒绝。'),
          h('button', { type: 'button', disabled: state.phase === 'running', onClick: () => action('enable-approval') }, '当前会话启用审批')),
        state.phase === 'lost' && h('div', { style: { padding: '6px 12px', fontSize: 12 } },
          h('span', null, '先重试核对；若要放弃未保存修改，请先下载工程备份。'),
          h('button', { type: 'button', onClick: () => action('discard-local') }, '放弃未保存修改，使用云端')),
        draft && h('div', { style: { padding: 12 } },
          h('textarea', { 'aria-label': '待发送到 DSH 的任务草稿', readOnly: true, value: draft, style: { width: '100%', minHeight: 80 } }),
          h('button', { onClick: async () => { try { await navigator.clipboard.writeText(draft); setState(s => ({ ...s, message: '已复制，请粘贴到 DSH 对话后发送' })) } catch { setState(s => ({ ...s, message: '请选中草稿文字后手动复制' })) } } }, '复制任务草稿'),
          h('button', { onClick: () => setDraft('') }, '关闭草稿')),
        h('iframe', { ref: frame, onLoad: () => { setState({ phase: 'idle', message: '正在打开工程…', ready: false }); context() }, title: '经纬知图应用', src: '/jwzt/site/workspace?dsh_session=' + encodeURIComponent(sessionId),
          allow: 'clipboard-read; clipboard-write; fullscreen',
          style: { width: '100%', flex: 1, minHeight: 0, border: 0 } }))
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'uiSession', 'layout'],
      apply(ctx) {
        ctx.effect(() => {
          const current = ctx.uiSession.adapter.current
          const panel = ctx.layout.panelInfo
          let session, lifetime
          const sync = () => {
            const next = panel.getSnapshot().activePanelId === null ? current.getSnapshot().key : undefined
            if (session === next) return
            lifetime?.abort(); requested = undefined; session = next
            if (!next) return
            lifetime = new AbortController()
            const signal = lifetime.signal
            void (async () => {
              while (!signal.aborted) {
                try {
                  const response = await fetch('/jwzt/chat-connect?session=' + encodeURIComponent(next), { signal })
                  if (!response.ok) throw Error('当前对话不可用')
                  const { requestId } = await response.json()
                  if (signal.aborted || current.getSnapshot().key !== next) return
                  if (!requestId) continue
                  ctx.sidebarRight.openTab('jwzt')
                  requested = { session: next, id: requestId, expires: Date.now() + 25000 }
                  selectSession(next)
                  for (const send of connectActions) send()
                } catch {
                  if (signal.aborted) return
                  await new Promise(resolve => setTimeout(resolve, 2500))
                }
              }
            })()
          }
          const stopSession = current.subscribe(sync), stopPanel = panel.subscribe(sync)
          sync()
          return () => { stopSession(); stopPanel(); lifetime?.abort(); requested = undefined }
        })
        ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'jwzt', title: () => '经纬知图', keepMounted: true,
          guide: [{ id: 'workbench', title: () => '经纬知图', description: () => '打开完整 GIS 工作台' }] }))
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id }, Workbench)))
      },
    }
  },
})
