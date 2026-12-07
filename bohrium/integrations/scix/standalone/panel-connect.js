import { setTimeout as sleep } from 'node:timers/promises'

// Only the window showing the requested chat may open its GIS tab. The final
// inspect receipt still comes from the newly bound native panel.
export function panelConnections() {
  const windows=new Map()
  return {
    async listen(p,signal) {
      const listeners=windows.get(p.scope)||new Map()
      windows.set(p.scope,listeners)
      let notify
      const event=new Promise(resolve=>{notify=resolve})
      listeners.set(p.route,notify)
      try {
        return await Promise.race([event,sleep(18000,false,{signal})])
      } finally {
        if (listeners.get(p.route)===notify) listeners.delete(p.route)
        if (!listeners.size) windows.delete(p.scope)
      }
    },
    async connect(c,p,exec) {
      if (!c.binding(p.chatId)) {
        const listeners=windows.get(p.scope)
        if (listeners?.size!==1) throw Error('请在一个玻尔科学空间窗口显示当前对话，再打开经纬知图')
        for (const notify of listeners.values()) notify(true)
        const signal=AbortSignal.any([exec.signal,AbortSignal.timeout(30000)])
        while (!c.binding(p.chatId)) { await sleep(150,null,{signal}); await p.check(exec.agent.session) }
      }
      return c.execute({kind:'inspect'},exec)
    },
    dispose(){for(const listeners of windows.values())for(const wake of listeners.values())wake(false);windows.clear()}
  }
}
