import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'

export const digest = text => createHash('sha256').update(text).digest('hex')
const idPattern = /^[a-f0-9]{64}$/
const MAX = 256 * 1024 * 1024
export function projectKey(session) {
  if (typeof session !== 'string' || !session || session.length > 200) throw Error('无效的宿主会话')
  return digest(session)
}
export function validateSnapshot(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX) throw Error('工程超过 256 MiB 或格式无效')
  const data = JSON.parse(text)
  if (!data || !Array.isArray(data.maps)) throw Error('不是经纬知图工程备份')
  return data
}
const preview = value => value === undefined ? { type: 'missing' } : {
  type: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
  value: typeof value === 'object' && value !== null ? `${Object.keys(value).length} 项` : typeof value === 'string' ? value.slice(0, 180) : value,
}
/** Bounded local structural diff. Unlike the server comparator this is NOT exact-number/identity QA. */
export function compare(before, after) {
  const a = validateSnapshot(before), b = validateSnapshot(after), changes = []
  let visited = 0, omitted = 0, imprecise = false
  const bulk = []
  const walk = (x, y, path, depth = 0, deferred = false) => {
    if (++visited > 50000 || depth > 40) { omitted++; return }
    if ([x, y].some(v => typeof v === 'number' && Number.isInteger(v) && !Number.isSafeInteger(v))) imprecise = true
    if (Object.is(x, y)) return
    // Compare map and layer metadata before spending the preview budget on geometry.
    if (!deferred && ((Array.isArray(x) && Array.isArray(y) && Math.max(x.length, y.length) > 128) ||
        /\/(?:geometry|features|coordinates|pixels|bands|raster|content|data)$/.test(path))) {
      bulk.push({ x, y, path, depth }); return
    }
    if (changes.length >= 100) { omitted++; return }
    if (x && y && typeof x === 'object' && typeof y === 'object' && Array.isArray(x) === Array.isArray(y)) {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (!path && ['_host_chats', '_host_assistant', '_host_view'].includes(key)) continue
        walk(x[key], y[key], path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'), depth + 1)
      }
    } else changes.push({ path, before: preview(x), after: preview(y) })
  }
  walk(a, b, '')
  for (const { x, y, path, depth } of bulk) {
    if (visited >= 50000 || changes.length >= 100) { omitted++; continue }
    if (!Array.isArray(x) || !Array.isArray(y)) { walk(x,y,path,depth,true); continue }
    const length = Math.max(x.length, y.length)
    for (let i = 0; i < length; i++) {
      if (visited >= 50000 || changes.length >= 100) { omitted += length - i; break }
      walk(x[i], y[i], path + '/' + i, depth + 1)
    }
  }
  return { algorithm: 'local-structural-preview/1', change: changes.length ? 'changed' : before === after ? 'unchanged' : 'unknown',
    changes, omitted, coverage: 'partial', scientific_qa: 'not_implied',
    unverified: ['按 JSON 路径比较，不保证对象重排的身份匹配；排除对话与临时选择状态',
      '数值按 JavaScript 解析，不作精确小数或大整数证明；外部源和像元未独立核验', ...(imprecise ? ['发现超出安全整数范围的数值'] : [])] }
}

export function createStore(root) {
  const tails = new Map()
  async function serial(key, action) {
    const previous = tails.get(key) || Promise.resolve()
    const next = previous.catch(() => {}).then(action); tails.set(key, next)
    try { return await next } finally { if (tails.get(key) === next) tails.delete(key) }
  }
  const dir = key => { if (!idPattern.test(key)) throw Error('无效工程标识'); return join(root, key) }
  async function atomic(file, bytes, check = () => {}) {
    await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
    const temp = `${file}.${randomUUID()}.tmp`
    try { await writeFile(temp, bytes, { mode: 0o600 }); check(); await rename(temp, file) }
    finally { await unlink(temp).catch(() => {}) }
  }
  async function meta(key) {
    try { return JSON.parse(await readFile(join(dir(key), 'project.json'), 'utf8')) }
    catch (e) { if (e.code !== 'ENOENT') throw e; return { revision: 0, hash: null, versions: [], receipts: {} } }
  }
  async function object(key, text) {
    validateSnapshot(text); const hash = digest(text), bytes = gzipSync(text)
    if (bytes.length > 32 * 1024 * 1024) throw Error('压缩工程超过 32 MiB，请缩小数据规模并下载备份')
    await atomic(join(dir(key), `${hash}.json.gz`), bytes); return hash
  }
  async function text(key, hash) {
    if (!idPattern.test(hash)) throw Error('无效快照标识')
    const value = gunzipSync(await readFile(join(dir(key), `${hash}.json.gz`)), { maxOutputLength: MAX }).toString('utf8')
    if (digest(value) !== hash) throw Error('本地工程校验失败，请保留数据目录')
    return value
  }
  const write = (key, m, check) => atomic(join(dir(key), 'project.json'), JSON.stringify(m), check)
  const assertRevision = (m, revision) => { if (m.revision !== revision) throw Error('本机工程版本已变化，拒绝覆盖，请重新打开工作台') }
  const baseline = (m, name) => ({ id: randomUUID(), name: String(name).slice(0, 100), revision: m.revision, sha256: m.hash, created_at: new Date().toISOString() })
  return {
    root,
    async recoveryText(key, hash) {
      const m = await meta(key)
      if (hash !== m.hash && !m.versions.some(v => v.sha256 === hash)) throw Error('参考版本不属于本工程')
      return text(key,hash)
    },
    async load(key) { const m = await meta(key); return { ...m, receipts: undefined, text: m.hash ? await text(key, m.hash) : null } },
    async workbenchState(key) {
      try { return JSON.parse(await readFile(join(dir(key),'workbench.json'),'utf8')) }
      catch (e) { if (e.code==='ENOENT') return {}; throw e }
    },
    updateWorkbench(key, update) {
      return serial(key, async () => {
        const state = await this.workbenchState(key)
        const result = update(state)
        const json = JSON.stringify(state)
        if (Buffer.byteLength(json)>32*1024*1024) throw Error('本机 Skill 库超过 32 MiB')
        await atomic(join(dir(key),'workbench.json'),json)
        return result
      })
    },
    retainVersion(key, revision, name) {
      return serial(key, async () => {
        const m=await meta(key)
        assertRevision(m,revision)
        if (!m.hash) throw Error('工程尚未保存')
        const version=baseline(m,name); m.versions.push(version); await write(key,m)
        return version
      })
    },
    async exists(key) { return Boolean((await meta(key)).hash) },
    seed(key, revision, value) { return serial(key, async () => {
      const m = await meta(key)
      if (m.hash) return
      if (!Number.isSafeInteger(revision) || revision < 1) throw Error('备份修订无效')
      m.hash = await object(key, value); m.revision = revision
      await write(key, m)
    }) },
    async receipt(key, id) { return (await meta(key)).receipts[id] },
    save(key, revision, value, name) { return serial(key, async () => {
      const m = await meta(key); assertRevision(m, revision)
      if (Object.values(m.receipts).some(x => x.status === 'running')) throw Error('工具正在执行，不能提交手动修改')
      const hash = await object(key, value)
      if (hash !== m.hash) { if (m.hash) m.versions.push(baseline(m, name || '手动修改前')); m.hash = hash; m.revision++ }
      await write(key, m); return { revision: m.revision, hash: m.hash }
    }) },
    queueExport(key,id,hash) { return serial(key,async () => {
      const m=await meta(key)
      if (m.receipts[id]) throw Error('导出编号已使用')
      m.receipts[id]={status:'queued',operation_kind:'export',operation_hash:hash}
      await write(key,m)
    }) },
    begin(key, revision, id, operation, modifying) { return serial(key, async () => {
      const m = await meta(key); assertRevision(m, revision)
      if (m.receipts[id] && !(m.receipts[id].status === 'queued' && operation.kind === 'export' && m.receipts[id].operation_hash === digest(JSON.stringify(operation)))) return m.receipts[id]
      if (!m.hash) throw Error('工程尚未保存')
      const base = modifying ? baseline(m, `修改前 · ${operation.version_name || operation.command || operation.kind}`) : null
      if (base) m.versions.push(base)
      m.receipts[id] = { status: 'running', operation_kind:operation.kind, operation_hash: digest(JSON.stringify(operation)), baseline: base }
      await write(key, m); return m.receipts[id]
    }) },
    observe(key, revision, id, operation, observed, check) { return serial(key, async () => {
      const m = await meta(key), previous = m.receipts[id]
      assertRevision(m, revision); check()
      if (previous?.status !== 'running' || previous.operation_hash !== digest(JSON.stringify(operation))) throw Error('只读任务记录无效')
      const receipt = { ...previous, status: 'succeeded', execution_id: id, result: {
        project_revision: revision, sha256: m.hash, baseline: null, observed, storage: 'local',
        diff: {change:'unchanged', changes:[], omitted:0, coverage:'partial', scientific_qa:'not_implied'},
        scientific_qa: 'not_implied',
      } }
      m.receipts[id] = receipt; await write(key, m, check); return receipt
    }) },
    versions: async key => (await meta(key)).versions,
    commit(key, revision, id, operation, value, observed, check) { return serial(key, async () => {
      const m = await meta(key), previous = m.receipts[id]
      if (previous?.status === 'succeeded') return previous
      if (previous?.status !== 'running' || previous.operation_hash !== digest(JSON.stringify(operation))) throw Error('执行记录无效')
      assertRevision(m, revision); check()
      const old = await text(key, m.hash), hash = await object(key, value), diff = compare(old, value)
      if (hash !== m.hash) { m.hash = hash; m.revision++ }
      const receipt = { status: 'succeeded', operation_kind:operation.kind, execution_id: id, operation_hash: previous.operation_hash,
        result: { project_revision: m.revision, sha256: m.hash, baseline: previous.baseline, diff, observed,
          storage: 'local', scientific_qa: 'not_implied' } }
      m.receipts[id] = receipt; await write(key, m, check); return receipt
    }) },
    fail(key, id, error) { return serial(key, async () => {
      const m = await meta(key)
      if (m.receipts[id]?.status === 'succeeded') return m.receipts[id]
      m.receipts[id] = { ...m.receipts[id], status: 'failed', error: String(error).slice(0, 1000) }
      await write(key, m); return m.receipts[id]
    }) },
    recover(key) { return serial(key, async () => {
      const m = await meta(key); let changed = false
      for (const r of Object.values(m.receipts)) if (['queued','running'].includes(r.status)) { r.status = 'failed'; r.error = '上次进程在提交前中断，保留已保存工程；不会自动重放'; changed = true }
      if (changed) await write(key, m)
    }) },
    async diff(key, before, after) {
      const m = await meta(key), a = m.versions.find(x => x.id === before), b = after ? m.versions.find(x => x.id === after) : { sha256: m.hash, revision: m.revision }
      if (!a || !b) throw Error('命名版本不属于当前本地工程')
      return { before: a, after: b, ...compare(await text(key, a.sha256), await text(key, b.sha256)) }
    },
    async export(key, format, data) {
      const mime = { png: 'image/png', pdf: 'application/pdf', svg: 'image/svg+xml' }[format]
      if (!mime || typeof data !== 'string' || data.length > 45 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw Error('导出文件格式或大小无效')
      const bytes = Buffer.from(data, 'base64')
      if (!bytes.length || bytes.length > 32 * 1024 * 1024) throw Error('导出文件超过 32 MiB 或为空')
      if (format === 'png' && !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || format === 'pdf' && bytes.subarray(0, 5).toString() !== '%PDF-' || format === 'svg' && !bytes.subarray(0, 1000).toString().includes('<svg')) throw Error('导出文件内容与格式不符')
      const filename = `${randomUUID()}.${format}`, file = join(dir(key), 'exports', filename)
      await atomic(file, bytes)
      return { filename, file, mime, bytes: bytes.length, sha256: digest(bytes) }
    },
    recordExport(key,revision,file) { return serial(key,async () => {
      const m=await meta(key); assertRevision(m,revision)
      ;(m.exports ||= []).push({revision,filename:file.filename,bytes:file.bytes,mime:file.mime})
      await write(key,m)
    }) },
    async exportHistory(key) {
      const m=await meta(key), records=[...(m.exports || [])]
      for (const receipt of Object.values(m.receipts)) {
        const value=receipt.result?.observed?.value
        if (receipt.status==='succeeded' && receipt.operation_kind==='export' && value?.filename) {
          records.push({revision:receipt.result.project_revision, filename:value.filename, mime:value.mime, bytes:value.bytes})
        }
      }
      return records.reverse()
    },
    async readExport(key, filename) {
      if (!/^[a-f0-9-]{36}\.(png|pdf|svg)$/.test(filename)) throw Error('无效导出文件名')
      return readFile(join(dir(key), 'exports', filename))
    },
  }
}
