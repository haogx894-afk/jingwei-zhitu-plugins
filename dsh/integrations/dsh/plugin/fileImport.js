/** Only named Shapefile parts, after a call-bound DSH approval. Never writes the source. */
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, normalize, parse, sep } from 'node:path'
import { createHash } from 'node:crypto'
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024
const extensions = ['shp', 'shx', 'dbf', 'prj', 'cpg']
export function fileRequest(params) {
  if (!params || typeof params !== 'object' || Array.isArray(params) || Object.keys(params).some(k => !['path','name','crs','stream'].includes(k))) throw Error('Shapefile 导入仅支持 path、name、crs 和 stream:false；不会读取其他路径或执行附加动作')
  const path = params.path
  if (typeof path !== 'string' || path.length > 4096 || !isAbsolute(path) || path.includes('\0') || path.split(/[\\/]/).includes('..') || !/\.shp$/i.test(path) || normalize(path) !== path) throw Error('请选择规范的本地 .shp 绝对路径；不支持网址、目录或其他文件类型')
  if (params.stream !== undefined && params.stream !== false) throw Error('浏览器导入必须完整嵌入，不能保留本地流式文件引用')
  for (const k of ['name','crs']) if (params[k] !== undefined && (typeof params[k] !== 'string' || !params[k].trim() || params[k].length > (k === 'crs' ? 8192 : 200))) throw Error(`无效导入参数 ${k}`)
  const suffix = extname(path), stem = path.slice(0, -suffix.length), uppercase = suffix === '.SHP'
  return { kind: 'shapefile', path, max_bytes: MAX_IMPORT_BYTES,
    files: extensions.map(ext => { const file = ext === 'shp' ? path : stem + '.' + (uppercase ? ext.toUpperCase() : ext); return { path: file, name: basename(file), required: ['shp','shx','dbf'].includes(ext) } }) }
}
async function noLinks(path) {
  let current = parse(path).root
  for (const part of path.slice(current.length).split(sep).filter(Boolean)) {
    current = current.endsWith(sep) ? current + part : current + sep + part
    if ((await lstat(current)).isSymbolicLink()) throw Error('文件路径含符号链接，请对真实文件路径重新申请单次批准')
  }
}
export async function readShapefile(params, signal) {
  const request = fileRequest(params), files = [], manifest = []; let total = 0
  const check = () => { if (signal.aborted) throw Error('文件读取已取消，数据不会交付或导入') }
  for (const item of request.files) {
    check(); let handle
    try {
      await noLinks(item.path)
      const parent = await realpath(dirname(item.path))
      check()
      handle = await open(item.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const before = await handle.stat()
      if (!before.isFile()) throw Error('只允许普通 Shapefile 数据文件，不能读取设备或管道')
      if (before.size > MAX_IMPORT_BYTES - total) throw Error('Shapefile 配套文件合计超过 20 MiB，未导入')
      const chunks = []; let size = 0
      for (;;) {
        check(); const buffer = Buffer.alloc(Math.min(65536, MAX_IMPORT_BYTES - total - size + 1))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
        if (!bytesRead) break
        size += bytesRead; if (size > MAX_IMPORT_BYTES - total) throw Error('Shapefile 读取超过 20 MiB，未导入')
        chunks.push(buffer.subarray(0, bytesRead))
      }
      check()
      const after = await handle.stat(), named = await lstat(item.path)
      if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || size !== before.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || named.isSymbolicLink() || named.ino !== before.ino || named.dev !== before.dev || await realpath(dirname(item.path)) !== parent) throw Error('读取期间文件或路径发生变化，请重新申请批准')
      const bytes = Buffer.concat(chunks); total += bytes.length
      files.push({ path: item.path, name: item.name, data_base64: bytes.toString('base64') })
      manifest.push({ path: item.path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    } catch (e) {
      if (e.code === 'ENOENT' && !item.required) continue
      if (e.code === 'ENOENT') throw Error(`缺少必需的配套文件 ${item.name}；未导入`)
      throw e
    } finally { await handle?.close() }
  }
  check()
  if (!params.crs && !files.some(f => /\.prj$/i.test(f.name))) throw Error('缺少 .prj 和明确的 crs；不会猜测坐标系，未导入')
  return { files, manifest, bytes: total }
}
