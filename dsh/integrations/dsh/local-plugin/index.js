import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { createStore, projectKey } from './store.js'
import { createControl } from './control.js'
import { registerTools, guide } from './tools.js'
export const inject = ['webServer', 'connection', 'sessions', 'tools', 'skills', 'approval']
const base = dirname(fileURLToPath(import.meta.url))
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain', '.woff2': 'font/woff2' }
export function createHandler({ control, store, sessionExists }) {
  return async (req, res, peer) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const url = new URL(req.url, 'http://localhost'), path = decodeURIComponent(url.pathname)
      if (req.method === 'POST' && path.startsWith('/jwzt-local/control/')) {
        if (!req.headers['content-type']?.startsWith('application/json')) throw Error('需要 JSON 请求')
        if (req.headers['sec-fetch-site'] === 'cross-site' || req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw Error('拒绝跨站请求')
        let size = 0; const chunks = []
        for await (const c of req) { size += c.length; if (size > 300 * 1024 * 1024) throw Error('请求过大'); chunks.push(c) }
        const value = await control.handle(peer, path.slice('/jwzt-local/control/'.length), JSON.parse(Buffer.concat(chunks)))
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); return
      }
      if (req.method !== 'GET') { res.writeHead(405); res.end(); return }
      if (path === '/jwzt-local/cartography-skills.json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(await readFile(join(base, 'dist/cartography-skills.json'))); return
      }
      if (path.startsWith('/jwzt-local/export/')) {
        const session = url.searchParams.get('session')
        if (!sessionExists(session)) throw Error('会话不存在')
        const file = path.slice('/jwzt-local/export/'.length), bytes = await store.readExport(projectKey(session), file)
        res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
        res.setHeader('Content-Disposition', `attachment; filename="${file}"`); res.end(bytes); return
      }
      let relative = path.replace(/^\/jwzt-local\/?/, '') || 'site/index.html'
      if (relative.endsWith('/')) relative += 'index.html'
      if (!/^(site|engine)\//.test(relative) || relative.split('/').some(p => p === '..' || p.startsWith('.')) || relative.includes('\\')) throw Error('资源不存在')
      const file = relative.startsWith('engine/') ? join(base, 'dist', relative) : join(base, relative)
      const bytes = await readFile(file)
      res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(bytes)
    } catch (e) { res.statusCode = e.code === 'ENOENT' ? 404 : 400; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ error: e.message })) }
  }
}
export function apply(ctx) {
  const store = createStore(join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'jwzt-local-v1'))
  const sessionExists = id => !!ctx.sessions.get(id)
  const control = createControl({ store, sessionExists, approval: request => ctx.approval.request(request) })
  const handler = createHandler({ store, control, sessionExists })
  registerTools(ctx, control)
  const cartography = JSON.parse(readFileSync(join(base, 'dist/cartography-skills.json'), 'utf8'))
  for (const skill of cartography) {
    ctx.skills.register({
      name: 'jwzt-local-' + skill.name, source: 'runtime', description: skill.title + '（' + skill.original + '）。' + skill.description,
      invocation: { modelInvocable: skill.category !== '参考', userInvocable: true },
      content: (skill.category === '参考' ? '此条只供解释外部宿主的使用条件。' :
        '在本地工作台使用 jwzt_local_inspect、jwzt_local_discover、jwzt_local_describe 核实输入与可用参数，再用 jwzt_local_command 执行；导出用 jwzt_local_export。保留源数据。本地版没有服务端配方和独立像元核验。')
        + '\n\n' + skill.content,
    })
  }
  ctx.skills.register({ name: 'jwzt-local-workbench', source: 'runtime', description: '无后端的本地 GIS 绘图、分析、保存与导出。', content: guide })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/jwzt-local', auth: 'required', handler(req, res) {
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) { res.writeHead(admission.rejection); res.end(); return }
    if (admission.peer.principal.kind !== 'owner') { res.writeHead(403); res.end(); return }
    return handler(req, res, admission.peer)
  } }))
  ctx.effect(() => () => control.dispose())
}
