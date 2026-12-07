import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve, extname, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
const ALLOWED = /^\/api\/(?:auth\/(?:login|logout|me|register)|gis(?:\/.*)?|assets(?:\/.*)?)$/
const MAX_BODY = 256 * 1024 * 1024

/** A fixed-origin relay. Call only after DSH's required Peer authorization. */
export function createRelay({ backend, sessionTitle, site = fileURLToPath(new URL('./dist/site/', import.meta.url)) }) {
  const upstream = new URL(backend)
  if (upstream.username || upstream.password || upstream.search || upstream.hash || upstream.pathname !== '/') throw Error('Backend must be an origin without credentials')
  if (upstream.protocol !== 'https:' && !(upstream.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(upstream.hostname))) throw Error('Remote backend requires HTTPS')
  const sessions = new Map()
  const controllers = new Set()
  const lifetime = new AbortController()
  let disposed = false
  let control
  const watched = new Map()
  function watch(peer) {
    if (watched.has(peer.id)) return
    const end = () => { sessions.delete(peer.id); watched.delete(peer.id) }
    watched.set(peer.id, { peer, end }); peer.signal.addEventListener('abort', end, { once: true })
  }
  async function backendRequest(peer, path, { method = 'GET', body, token } = {}) {
    if (disposed || peer.signal.aborted || !sessions.has(peer.id)) throw Object.assign(Error('请先登录经纬知图'), { status: 401 })
    if (!/^\/api\/gis\/workspaces\/[0-9a-f-]+\/harness\//i.test(path)) throw Error('Invalid control endpoint')
    const result = await fetch(new URL(path, upstream), { method, redirect: 'error', signal: AbortSignal.any([lifetime.signal, peer.signal, AbortSignal.timeout(30000)]),
      headers: { cookie: sessions.get(peer.id), 'Content-Type': 'application/json', ...(token ? { 'X-Jwzt-Binding': token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const data = await result.json().catch(error => { if (result.ok) throw error; return {} })
    if (!result.ok) {
      // Pydantic's input may contain a full private project. Surface only paths/messages.
      const detail = typeof data.detail === 'string' ? data.detail : Array.isArray(data.detail)
        ? data.detail.slice(0, 5).map(e => `${Array.isArray(e.loc) ? e.loc.join('.') : '请求'}: ${String(e.msg || '参数无效').slice(0, 250)}`).join('；')
        : `工程请求失败（${result.status}）`
      throw Object.assign(Error(detail), { status: result.status })
    }
    return data
  }

  async function handle(req, res, peer) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (disposed || !peer || peer.signal.aborted) { res.writeHead(401); res.end(); return }
    watch(peer)
    const path = new URL(req.url, 'http://relay.invalid')
    const abort = new AbortController()
    controllers.add(abort)
    const onClose = () => { if (!res.writableEnded) abort.abort() }
    const onPeerEnd = () => { sessions.delete(peer.id); abort.abort() }
    res.once('close', onClose)
    peer.signal.addEventListener('abort', onPeerEnd, { once: true })
    try {
      if (path.pathname === '/jwzt/chat-connect') {
        if (req.method !== 'GET' || !control) { res.writeHead(405); res.end(); return }
        // The desktop protocol forwards completed HTTP responses, including bounded long polls.
        let finish
        const next = new Promise(resolve => { finish = resolve })
        const unsubscribe = control.watchChat(path.searchParams.get('session'), peer, finish)
        const canceled = () => finish(null)
        abort.signal.addEventListener('abort', canceled, { once: true })
        const timer = setTimeout(canceled, 12000)
        try {
          const requestId = await next
          if (!abort.signal.aborted) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ requestId })) }
        } finally { clearTimeout(timer); abort.signal.removeEventListener('abort', canceled); unsubscribe() }
        return
      }
      if (path.pathname.startsWith('/jwzt/control/')) {
        if (!control || req.method !== 'POST') { res.writeHead(405); res.end(); return }
        const chunks = []; let size = 0
        for await (const chunk of req) { size += chunk.length; if (size > 48 * 1024 * 1024) throw Object.assign(Error('工程请求过大'), { status: 413 }); chunks.push(chunk) }
        let data
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw Object.assign(Error('请求必须是 JSON'), { status: 400 }) }
        const result = await control.handle(peer, path.pathname.slice('/jwzt/control/'.length), data, abort.signal)
        if (result instanceof Uint8Array) { res.setHeader('Content-Type', 'application/octet-stream'); res.end(result); return }
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result)); return
      }
      if (path.pathname === '/jwzt/site' || path.pathname.startsWith('/jwzt/site/')) {
        if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return }
        const relative = decodeURIComponent(path.pathname.slice('/jwzt/site'.length))
        let target = resolve(site, '.' + relative)
        if (target !== resolve(site) && !target.startsWith(resolve(site) + sep)) { res.writeHead(403); res.end(); return }
        try { if (!(await stat(target)).isFile()) target = resolve(site, 'index.html') }
        catch { if (extname(relative)) { res.writeHead(404); res.end(); return }; target = resolve(site, 'index.html') }
        const bytes = await readFile(target)
        res.setHeader('Content-Type', MIME[extname(target)] || 'application/octet-stream')
        res.setHeader('Content-Security-Policy', "frame-ancestors 'self'")
        res.end(req.method === 'HEAD' ? undefined : bytes)
        return
      }
      const api = path.pathname.slice('/jwzt'.length)
      if (!path.pathname.startsWith('/jwzt/api/') || !ALLOWED.test(api)) { res.writeHead(404); res.end(); return }
      // Grants are owned by the broker. The embedded website never dispatches its own model.
      if (/\/harness(?:\/|$)/.test(api) || /\/(?:v1\/chat\/completions|conversation-summary)$/.test(api)) { res.writeHead(403); res.end(); return }
      if (/^\/api\/auth\/(login|logout|register)$/.test(api) && control?.hasPeerBinding(peer)) {
        res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ detail: '请先解除工程绑定，再切换或退出账号' })); return
      }
      if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) { res.writeHead(405); res.end(); return }
      if (Number(req.headers['content-length'] || 0) > MAX_BODY) { res.writeHead(413); res.end(); return }
      const headers = new Headers()
      for (const name of ['content-type', 'accept', 'range', 'x-base-revision', 'x-project-revision', 'x-project-warnings', 'x-rustgis-turn']) {
        if (typeof req.headers[name] === 'string') headers.set(name, req.headers[name])
      }
      const state = sessions.get(peer.id)
      if (state) headers.set('cookie', state)
      const workspace = /^\/api\/gis\/workspaces\/([0-9a-f-]+)/i.exec(api)?.[1]
      if (workspace && typeof req.headers['x-jwzt-client'] === 'string') {
        const token = control?.tokenFor(peer, workspace, req.headers['x-jwzt-client'])
        if (token) headers.set('X-Jwzt-Binding', token)
      }
      let length = 0
      async function* body() {
        for await (const chunk of req) { length += chunk.length; if (length > MAX_BODY) throw Error('Request exceeds 256 MiB'); yield chunk }
      }
      const target = new URL(api + path.search, upstream)
      const result = await fetch(target, { method: req.method, headers, signal: abort.signal, redirect: 'manual',
        ...(!['GET', 'HEAD'].includes(req.method) ? { body: Readable.from(body()), duplex: 'half' } : {}) })
      // The GIS session never reaches an iframe, URL, project, or model context.
      if (api === '/api/auth/login' || api === '/api/auth/register') {
        if (result.ok) {
          const cookie = result.headers.getSetCookie().find(value => value.startsWith('session='))
          if (cookie) sessions.set(peer.id, cookie.split(';')[0])
        }
      }
      // A request started before login must not clear the newly installed session.
      if ((api === '/api/auth/logout' && result.ok || result.status === 401) && state && sessions.get(peer.id) === state) sessions.delete(peer.id)
      res.statusCode = result.status
      for (const name of ['content-type', 'content-disposition', 'content-range', 'accept-ranges']) {
        if (result.headers.has(name)) res.setHeader(name, result.headers.get(name))
      }
      if (result.status >= 300 && result.status < 400) { res.statusCode = 502; res.end('Backend redirects are not forwarded'); return }
      if (sessionTitle && result.ok && req.method === 'GET' && /^\/api\/gis\/workspaces(?:\/[0-9a-f-]{36})?$/.test(api)) {
        const data = await result.json()
        for (const item of Array.isArray(data) ? data : [data]) {
          if (item.dsh_session_id) item.dsh_session_title = sessionTitle(item.dsh_session_id) || item.dsh_session_title
        }
        res.removeHeader('content-length')
        res.end(JSON.stringify(data)); return
      }
      if (result.headers.get('content-type')?.includes('text/html') && /^\/api\/gis\/app\/(?:index.html)?$/.test(api)) {
        const html = (await result.text()).replaceAll('"/api/gis"', '"/jwzt/api/gis"').replaceAll('src="/api/gis/', 'src="/jwzt/api/gis/')
        res.end(html); return
      }
      if (!result.body || req.method === 'HEAD') res.end()
      else await pipeline(Readable.fromWeb(result.body), res)
    } catch (error) {
      if (!res.headersSent) { res.writeHead(error.status || 502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ detail: error.status ? error.message : '经纬知图服务连接失败，请检查后端配置', ...(error.code ? { code: error.code } : {}) })) }
      else res.destroy()
    } finally {
      controllers.delete(abort)
      res.removeListener('close', onClose)
      peer.signal.removeEventListener('abort', onPeerEnd)
    }
  }
  return { handle, backendRequest, setControl(value) { control = value }, dispose() {
    disposed = true; lifetime.abort(); sessions.clear(); for (const c of controllers) c.abort(); controllers.clear()
    for (const { peer, end } of watched.values()) peer.signal.removeEventListener('abort', end)
    watched.clear()
  } }
}
