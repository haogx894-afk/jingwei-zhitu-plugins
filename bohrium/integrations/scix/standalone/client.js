window.__ModuleLoader__.load({
  id: '@jwzt/dsh-workbench',
  factory(require) {
    const React = require('react'), h = React.createElement, id = '@jwzt/dsh-workbench'
    const windowId = crypto.randomUUID().replaceAll('-', '')
    function Workbench({sessionId, inputActions, currentSession}) {
      const [state, setState] = React.useState(null)
      const [attempt, retry] = React.useReducer(n => n + 1, 0)
      React.useEffect(() => {
        const stop = new AbortController()
        ;(async () => {
          const url = '/jwzt/open?session=' + encodeURIComponent(sessionId) + '&window=' + windowId
          const response = await fetch(url, {method:'POST', headers:{'X-Jwzt-Panel':'1'}, signal:stop.signal})
          const result = await response.json()
          if (!response.ok) throw Error(result.detail || '本地工程暂时无法打开')
          if (!stop.signal.aborted) setState({sessionId, path:result.path})
        })().catch(e => { if (!stop.signal.aborted) setState({sessionId, error:e.message}) })
        return () => stop.abort()
      }, [sessionId, attempt])
      if (state?.sessionId !== sessionId) return h('p', {role:'status'}, '正在打开本机工程…')
      if (state.error) return h('p', {role:'alert'}, state.error, ' ', h('button',{onClick:retry},'重试'))
      return h('iframe', {key:state.path, ref:node=>{
        if (node) node.jwztDraft = (session,text) => {
          if (session !== sessionId || currentSession?.() !== sessionId || typeof text !== 'string' || text.length > 20000) return false
          try {
            const target = inputActions?.captureInsertion?.()
            return Boolean(target && inputActions.insertText?.(text,target))
          } catch { return false }
        }
      }, title:'经纬知图', src:state.path, allow:'clipboard-read; clipboard-write; fullscreen', style:{width:'100%',height:'100%',border:0}})
    }
    // A released session reference in Bohrium 0.11.3 can disable its shared
    // slot renderer until the window reloads. Recover only our selected canvas.
    let recovered
    const listeners = new Set()
    const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
    const notify = () => { for (const fn of listeners) fn() }
    function NativePanel(props) {
      const [anchor, setAnchor] = React.useState(null)
      const owner = React.useSyncExternalStore(subscribe, () => recovered)
      const canvas = anchor?.closest('[data-widget-panel-canvas][data-widget-tab-id]')
      const covered = owner && owner.session === props.sessionId && owner.node.parentElement === canvas
      return h('div', { ref: setAnchor, 'data-jwzt-native-panel': '', style: { height: '100%' } },
        !props.sessionId ? '正在等候玻尔科学空间本地会话…' : anchor && !covered ? h(Workbench, props) : null)
    }
    function recoverBlankTab(ctx) {
      const right = ctx.sidebarRight
      const current = ctx.uiSession?.adapter?.current
      if (!right?.mounted?.subscribe || !right.active || !right.isExpanded || !current?.subscribe) return
      let pending, since
      const clear = () => {
        if (!recovered) return
        const previous = recovered
        recovered = undefined
        try { previous.root.unmount() }
        catch { console.warn('经纬知图面板卸载时遇到错误') }
        finally { previous.node.remove(); notify() }
      }
      const verify = () => {
        const session = right.mounted.getSnapshot()
        const tab = right.active()
        const eligible = session && current.getSnapshot()?.key === session && tab?.kind === 'jwzt' && right.isExpanded()
        const matches = eligible ? Array.from(document.querySelectorAll('[data-widget-panel-canvas][data-widget-tab-id]')).filter(
          el => el.dataset.widgetTabId === tab.id && el.dataset.widgetPanelId === 'dsh-tab:' + id && el.getClientRects().length) : []
        const canvas = matches.length === 1 ? matches[0] : null
        if (recovered && (recovered.session !== session || recovered.node.parentElement !== canvas || !canvas?.isConnected)) clear()
        if (!canvas || recovered || canvas.querySelector('[data-jwzt-native-panel]')) { pending = undefined; return }
        if (pending?.canvas !== canvas || pending.session !== session) { pending = { canvas, session }; since = Date.now(); return }
        if (Date.now() - since < 1200) return
        const node = document.createElement('div')
        node.style.cssText = 'flex:0 0 100%;height:100%;min-height:0;width:100%'
        // Transfer ownership only after the root can be constructed.
        since = Date.now()
        try {
          const root = require('react-dom/client').createRoot(node)
          recovered = { session, node, root }
          canvas.prepend(node)
          root.render(h(Workbench, { sessionId: session, useTabInfo: () => ({ tab: { visible: true } }) }))
          notify()
        } catch {
          clear()
          console.warn('经纬知图暂时无法恢复本标签页')
          return
        }
        pending = undefined
      }
      const offMount = right.mounted.subscribe(verify)
      const offSession = current.subscribe(verify)
      const timer = setInterval(verify, 400)
      return () => { clearInterval(timer); offMount(); offSession(); clear() }
    }

    function registerNewTaskEntry(ctx) {
      const current = ctx.uiSession.adapter.current
      const launcherSelector = '[data-widget-workspace-launcher]'
      const locationSelector = '.scix-home-project-bar__device, .scix-home-project-bar__device-label'
      const visible = node => node.getClientRects().length > 0
      const isLocal = () => {
        const controls = Array.from(document.querySelectorAll(locationSelector)).filter(visible)
        return controls.length === 1 && /^(本地|local)$/i.test((controls[0].title || controls[0].textContent).trim())
      }
      const prompt = '打开经纬知图，请调用 jwzt_connect 连接当前会话。'
      let entry, frame, observing = false
      function clear() {
        entry?.remove()
        entry = undefined
      }
      function launcherActions() {
        if (current.getSnapshot()?.key || !isLocal()) return
        const launchers = Array.from(document.querySelectorAll(launcherSelector)).filter(visible)
        if (launchers.length === 1 && launchers[0].getAttribute('aria-busy') !== 'true')
          return launchers[0].querySelector(':scope > .widget-workspace-launcher-actions')
      }
      function render() {
        frame = undefined
        const actions = launcherActions()
        if (entry && entry.parentElement === actions) return
        clear()
        if (!actions) return
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'widget-workspace-launcher-action'
        button.textContent = '经纬知图'
        button.title = '在当前任务准备打开 GIS 工作台的指令'
        button.onclick = () => {
          if (launcherActions() !== actions) return
          const composers = Array.from(document.querySelectorAll('.scix-home-composer-runtime')).filter(visible)
          const composer = composers.length === 1 ? composers[0] : null
          const input = composer?.querySelector('[contenteditable="true"][role="textbox"], textarea')
          const text = input?.value ?? input?.textContent
          input?.focus()
          // Insert through the active editor so the host retains its draft and attachments.
          const inserted = input && !text && document.activeElement === input &&
            document.execCommand('insertText', false, prompt)
          ctx.scix.notify({message: inserted ? '发送输入框里的指令即可打开经纬知图。' :
            '请在当前输入框加上「打开经纬知图」并发送。'})
        }
        entry = button
        actions.append(button)
      }
      function schedule() {
        if (frame === undefined) frame = requestAnimationFrame(render)
      }
      const observer = new MutationObserver(schedule)
      function sync() {
        if (current.getSnapshot()?.key) {
          observer.disconnect()
          observing = false
          cancelAnimationFrame(frame)
          frame = undefined
          clear()
        } else if (!observing) {
          observing = true
          observer.observe(document.body, {childList:true, subtree:true, attributes:true,
            attributeFilter:['title', 'aria-busy', 'hidden']})
          schedule()
        }
      }
      const unsubscribe = current.subscribe(sync)
      sync()
      return () => {
        observer.disconnect()
        unsubscribe()
        cancelAnimationFrame(frame)
        clear()
      }
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'uiSession', 'layout', 'scix'],
      apply(ctx) {
        ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'jwzt', title: () => '经纬知图', keepMounted: true,
          guide: [{ id: 'workbench', title: () => '经纬知图', description: () => '打开完整 GIS 工作台' }] }))
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id }, props => h(NativePanel,{...props,currentSession:()=>ctx.uiSession.adapter.current.getSnapshot()?.key}))))
        ctx.effect(() => registerNewTaskEntry(ctx))
        ctx.effect(() => recoverBlankTab(ctx))
        ctx.effect(() => {
          const current=ctx.uiSession?.adapter?.current
          if (!current?.subscribe) return
          let previous, stop
          const sync=()=>{
            const id=current.getSnapshot()?.key
            if (id===previous) return
            previous=id; stop?.abort()
            if (!id) return
            stop=new AbortController()
            const signal=stop.signal
            ;(async()=>{
              while (!signal.aborted) {
                try {
                  const response=await fetch('/jwzt/listen?session='+encodeURIComponent(id)+'&window='+windowId,{signal})
                  if (!response.ok) throw Error()
                  const event=await response.json()
                  if (event.open && !signal.aborted && current.getSnapshot()?.key===id) ctx.sidebarRight.openTab('jwzt')
                } catch { if (!signal.aborted) await new Promise(done=>setTimeout(done,2500)) }
              }
            })()
          }
          const off=current.subscribe(sync); sync()
          return ()=>{off();stop?.abort()}
        })

      },
    }
  },
})
