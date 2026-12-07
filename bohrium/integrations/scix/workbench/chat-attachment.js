import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, isAbsolute, normalize } from 'node:path'

// Only resolve references recorded by the host in the latest attachment-bearing user turn.
export async function selectAttachment(store, sessionId, filename) {
  if (filename !== undefined && (!filename || /[/\\\x00-\x1f]/.test(filename))) throw Error('只填写聊天附件的文件名')
  if (!store?.listSessionRuns) throw Error('当前玻尔科学空间版本无法读取聊天附件记录')
  const runs = await store.listSessionRuns(sessionId)
  const batch = runs.filter(r => r.sessionId === sessionId && r.attachments?.length)
    .sort((a, b) => b.startedAt - a.startedAt)[0]?.attachments || []
  const candidates = batch.filter(ref => ref.kind === 'fsref' && ref.target === 'local' && ref.entryKind === 'file'
    && typeof ref.filename === 'string' && /\.(geojson|zip)$/i.test(ref.filename) && (!filename || filename === ref.filename))
  if (candidates.length !== 1) throw Error(candidates.length ? '本条消息有多个匹配附件，请指定唯一文件名' : '当前会话最近一批附件中没有匹配的本地 GeoJSON 或 Shapefile ZIP，请附上文件')
  const { filename: name, path, fileSize, id } = candidates[0]
  if (typeof path !== 'string' || !isAbsolute(path) || normalize(path) !== path || basename(path) !== name
    || /[\x00-\x1f\x7f]/.test(path) || id !== 'fsref:local:' + path) throw Error('附件引用无效，请重新选择文件')
  if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > 20 * 1024 * 1024) throw Error('聊天附件导入支持 1 字节至 20 MiB 的文件')
  return { name, path, size: fileSize }
}

export async function readApprovedFile(ref, signal) {
  signal.throwIfAborted()
  if (await realpath(ref.path) !== ref.path) throw Error('请直接附上原文件')
  const selected = await lstat(ref.path, { bigint: true })
  const file = await open(ref.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await file.stat({ bigint: true })
    if (before.dev !== selected.dev || before.ino !== selected.ino || !before.isFile() || before.size !== BigInt(ref.size)) throw Error('附件已变化，请重新选择文件')
    const bytes = Buffer.alloc(ref.size)
    let offset = 0
    while (offset < bytes.length) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(bytes, offset, Math.min(bytes.length - offset, 1024 * 1024), offset)
      if (!bytesRead) throw Error('未能读取完整附件')
      offset += bytesRead
    }
    const after = await file.stat({ bigint: true })
    const current = await lstat(ref.path, { bigint: true })
    if (current.dev !== before.dev || current.ino !== before.ino || await realpath(ref.path) !== ref.path || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || before.size !== after.size) throw Error('附件在导入时发生变化，请重新选择文件')
    signal.throwIfAborted()
    return bytes
  } finally { await file.close() }
}
