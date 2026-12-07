import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { digest } from './store.js'

// Read the candidate without changing the store. The panel must restore it in
// the bundled engine before the first revision is published.
export async function recoveryCandidate(directory, peer) {
  const workspace = await peer.selected()
  if (!workspace) return null
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(workspace)) throw Error('旧工程编号损坏，请从备份恢复')
  const base = join(directory, 'recovery', peer.scope, workspace)
  try {
    const record = JSON.parse(await readFile(base + '.json','utf8'))
    const text = await readFile(base + '.rgis','utf8')
    if (digest(text) !== record.sha256 || !Number.isSafeInteger(record.revision) || record.revision < 1)
      return {workspace,error:'本机旧工程备份校验失败，请另选备份'}
    return {workspace,text,revision:record.revision,sha256:record.sha256}
  } catch (e) {
    if (e.code === 'ENOENT') return {workspace}
    if (e instanceof SyntaxError) return {workspace,error:'本机备份索引损坏，请另选备份'}
    throw e
  }
}
