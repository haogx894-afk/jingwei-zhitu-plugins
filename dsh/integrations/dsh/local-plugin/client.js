window.__ModuleLoader__.load({
  id: '@jwzt/dsh-workbench-local',
  factory(require) {
    const React = require('react'), h = React.createElement, id = '@jwzt/dsh-workbench-local'
    function Workbench({ sessionId }) {
      const frame = React.useRef(null)
      const context = () => frame.current?.contentWindow?.postMessage({ jwztLocal: 'session', sessionId }, location.origin)
      React.useEffect(() => {
        const listener = event => { if (event.origin === location.origin && event.source === frame.current?.contentWindow && event.data?.jwztLocal === 'ready') context() }
        window.addEventListener('message', listener); context()
        return () => window.removeEventListener('message', listener)
      }, [sessionId])
      return h('iframe', { key: sessionId, ref: frame, onLoad: context, title: '经纬知图本地体验', src: '/jwzt-local/site/', allow: 'clipboard-read; clipboard-write; fullscreen', style: { width: '100%', height: '100%', border: 0 } })
    }
    return { inject: ['slots', 'sidebarRightTabs', 'layout'], apply(ctx) {
      ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'jwzt-local', title: () => '经纬知图·本地体验', keepMounted: true,
        guide: [{ id: 'workbench', title: () => '经纬知图·本地体验', description: () => '无需经纬知图账号，导入本地数据即可绘图' }] }))
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id }, Workbench)))
    } }
  },
})
