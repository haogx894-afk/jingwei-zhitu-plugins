import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, link, unlink, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const fail = (status, message) => Object.assign(Error(message), { status })
const refs = ['BOHR_ACCESS_KEY', 'ACCESS_KEY', 'BOHR_OPENAPI_HOST', 'BOHRIUM_ENV', 'BOHR_MANAGED_MODE', 'BOHR_CONFIG_DIR']

// Only desktop-managed credentials can establish the account. A shelf or peer id is machine-wide.
export function platformIdentity(ctx, offlineDirectory) {
  let last, verified
  return async () => {
    const values = await Promise.all(refs.map(key => ctx.credentials.resolve(key)))
    const env = Object.fromEntries(refs.flatMap((key, i) => values[i]?.source === 'host' && values[i].value ? [[key, values[i].value]] : []))
    if (!env.BOHR_ACCESS_KEY || !env.BOHR_OPENAPI_HOST) throw fail(403, '请先登录玻尔科学空间，再打开本会话的经纬知图')
    const stamp = createHash('sha256').update(JSON.stringify(env)).digest('hex')
    if (last !== stamp || !verified) {
      last = stamp
      verified = (async () => {
        let cache
        if (offlineDirectory) {
          const key = await installKey(offlineDirectory)
          const tag = createHmac('sha256',key).update(stamp).digest('hex')
          cache = join(offlineDirectory,'account-' + tag + '.json')
          try {
            const [host,id] = JSON.parse(await readFile(cache,'utf8'))
            if (host === env.BOHR_OPENAPI_HOST && typeof id === 'string' && /^[\w-]{1,100}$/.test(id)) return JSON.stringify([host,id])
          } catch (e) { if (e.code !== 'ENOENT') throw e }
        }
        const account = await exec(ctx.get('brainPlatformCredentials')?.bohr || 'bohr', ['auth','whoami','--no-interactive','-o','json'], {
        env: { PATH: process.env.PATH, HOME: homedir(), ...env }, timeout: 15000, maxBuffer: 65536
      }).then(({ stdout }) => {
        const result = JSON.parse(stdout)
        const id = result.data?.user_id
        if (!result.ok || !(Number.isSafeInteger(id) && id > 0 || typeof id === 'string' && /^[\w-]{1,100}$/.test(id))) throw Error()
        return JSON.stringify([env.BOHR_OPENAPI_HOST, String(id)])
      })
        if (cache) {
          const temp = cache + '.' + randomUUID()
          try { await writeFile(temp,account,{mode:0o600,flag:'wx'}); await rename(temp,cache) }
          finally { await unlink(temp).catch(e=>{ if (e.code!=='ENOENT') throw e }) }
        }
        return account
      })().catch(() => {
        if (last === stamp) verified = undefined
        throw fail(503, '暂时无法核对玻尔科学空间账号，请重试')
      })
    }
    return verified
  }
}

async function installKey(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const dest = join(directory, 'installation.key')
  try { return await readFile(dest) } catch (e) { if (e.code !== 'ENOENT') throw e }
  const temp = join(directory, randomUUID())
  await writeFile(temp, randomBytes(32), { mode: 0o600, flag: 'wx' })
  try { await link(temp, dest) } catch (e) { if (e.code !== 'EEXIST') throw e }
  finally { await unlink(temp) }
  return readFile(dest)
}

export function sessionService({ backend, identity, session, stored = async () => false, directory = join(homedir(), 'Library', 'Application Support', 'jwzt-scix'), fetcher = fetch }) {
  const lifetime = new AbortController()
  let key
  const logins = new Map(), openings = new Map()
  const origin = new URL(backend).origin
  async function json(path, options) {
    const res = await fetcher(new URL(path, origin), { redirect: 'error', signal: AbortSignal.timeout(20000), ...options })
    return res
  }
  async function scoped(peer, chatId, windowId) {
    if (peer.signal.aborted || lifetime.signal.aborted) throw fail(409, '玻尔科学空间连接已经关闭')
    if (!uuid.test(chatId)) throw fail(409, '当前玻尔科学空间本地会话尚未就绪')
    const live = session(chatId)
    if (!live && !(await stored(chatId))) throw fail(409, '当前玻尔科学空间本地会话尚未就绪')
    const account = await identity()
    key ||= installKey(directory).catch(e => { key = undefined; throw e })
    const secret = await key
    if (secret.length !== 32) throw fail(503, '本机工程身份文件无效，请恢复备份')
    const derive = purpose => createHmac('sha256', secret).update(JSON.stringify([purpose, origin, account, chatId])).digest('hex')
    const scope = derive('scope').slice(0,32)
    async function check(expectedSession) {
      const current = session(chatId)
      const unavailable = live ? current !== live : !current && !(await stored(chatId))
      if (lifetime.signal.aborted || unavailable || (expectedSession && expectedSession !== current) || await identity() !== account) {
        throw fail(403, '玻尔科学空间账号或会话已经切换，请重新打开当前会话工作台')
      }
    }
    async function login() {
      const body = JSON.stringify({ username: 'scix_' + derive('user').slice(0,27), password: derive('password') })
      const post = verb => json('/api/auth/' + verb, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      let res = await post('login')
      if (res.status === 401) {
        res = await post('register')
        if (res.status === 409) res = await post('login')
      }
      const cookie = res.headers.getSetCookie().find(s => s.startsWith('session='))?.split(';')[0]
      if (!res.ok || !cookie) throw fail(503, '工程服务未授予当前玻尔科学空间会话访问权限，请检查服务或注册审核设置')
      // The service verifies its own cookie. Its expiry is used here only to schedule a fresh login.
      const payload = cookie.slice('session='.length).split('.')[1]
      let expires
      try { expires = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))?.exp }
      catch { throw fail(502, '工程服务返回了无效的会话期限') }
      if (!Number.isSafeInteger(expires) || expires <= 0) throw fail(502, '工程服务返回了无效的会话期限')
      return { cookie, expires: expires * 1000 }
    }
    const cookie = async () => {
      await check()
      const cached = logins.get(scope)
      if (cached) {
        const current = await cached
        if (current.expires > Date.now() + 30000) return current.cookie
        if (logins.get(scope) === cached) logins.delete(scope)
      }
      let pending = logins.get(scope)
      if (!pending) {
        pending = login().catch(e => { if (logins.get(scope) === pending) logins.delete(scope); throw e })
        logins.set(scope, pending)
      }
      return (await pending).cookie
    }
    const forget = async old => {
      const cached = logins.get(scope)
      if (cached && (await cached).cookie === old && logins.get(scope) === cached) logins.delete(scope)
    }
    const pointer = join(directory, scope + '.workspace')
    async function remember(workspace) {
      if (!uuid.test(workspace)) throw fail(400, '工程编号无效')
      const temp = join(directory, randomUUID())
      await writeFile(temp, workspace, { mode: 0o600, flag: 'wx' })
      try { await rename(temp, pointer) } finally { await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e }) }
    }
    async function selected() {
      try { return await readFile(pointer, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e; return null }
    }
    function receiptPath(workspace, id) {
      if (!uuid.test(workspace) || !uuid.test(id)) throw fail(400, '导出编号无效')
      return join(directory, scope + '.' + workspace + '.' + id + '.export')
    }
    async function saveExport(workspace, id, value) {
      const dest = receiptPath(workspace, id)
      const temp = join(directory, randomUUID())
      await writeFile(temp, JSON.stringify(value), { mode:0o600, flag:'wx' })
      try { await rename(temp, dest) }
      finally { await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e }) }
    }
    async function savedExport(workspace, id) {
      try { return JSON.parse(await readFile(receiptPath(workspace, id), 'utf8')) }
      catch (e) { if (e.code === 'ENOENT') return null; throw e }
    }
    const route = windowId ? scope + '.' + windowId : scope
    return { id: route, signal: lifetime.signal, requestSignal: peer.signal, chatId, scope, route, check, cookie, forget, remember, selected, saveExport, savedExport }
  }
  async function open(p) {
    await p.check()
    if (!openings.has(p.scope)) {
      const findOrCreate = async () => {
        let cookie = await p.cookie()
        const selected = await p.selected()
        if (selected !== null && !uuid.test(selected)) throw fail(409, '本会话的工程记录无效，请检查本机备份')
        const path = selected ? '/api/gis/workspaces/' + selected : '/api/gis/workspaces?limit=1'
        const load = () => json(path, { headers: { cookie } })
        let result = await load()
        if (result.status === 401) { await p.forget(cookie); cookie = await p.cookie(); result = await load() }
        if (selected && result.status === 404) return null
        if (!result.ok) throw fail(503, '暂时无法恢复本会话记录的工程')
        const data = await result.json()
        let item = selected ? data : data[0]
        if (!item) {
          await p.check()
          const created = await json('/api/gis/workspaces', { method: 'POST', headers: { cookie } })
          if (!created.ok) throw fail(503, '本会话工程创建失败')
          item = await created.json()
        }
        if (!uuid.test(item.id)) throw fail(502, '工程服务返回了无效的工程编号')
        if (!selected) await p.remember(item.id)
        return item.id
      }
      openings.set(p.scope, findOrCreate().finally(() => openings.delete(p.scope)))
    }
    const id = await openings.get(p.scope)
    await p.check()
    return '/jwzt/s/' + p.chatId + '/' + p.route + '/site/workspace' + (id ? '/' + id : '?choose=1')
  }
  return { scoped, open, dispose() { lifetime.abort(); logins.clear(); openings.clear() } }
}
