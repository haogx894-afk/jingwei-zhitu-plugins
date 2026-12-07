/** Project-local attachment identity; does not contain credentials or provider file IDs. */
export type AttachmentContext = {
  version: 1; workspace: string; current: string; history: string[]
  importSelected?: Record<string, string[]>; selected: Record<string, string[]>; imports: Record<string, string[]>
}
export const newAttachmentContext = (workspace: string): AttachmentContext => ({ version: 1, workspace, current: crypto.randomUUID(), history: [], selected: {}, importSelected: {}, imports: {} })
export function restoreAttachmentContext(text: string, workspace: string): AttachmentContext {
  try {
    const v = JSON.parse(text)._host_attachments
    const id = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s)
    if (v?.version !== 1 || v.workspace !== workspace || !id(v.current) || !Array.isArray(v.history) || v.history.length > 30 || !v.history.every(id)) throw Error()
    const result = newAttachmentContext(workspace); result.current = v.current; result.history = v.history
    for (const [key, value] of Object.entries(v.selected || {})) if (id(key) && Array.isArray(value) && value.length <= 20 && value.every(id)) result.selected[key] = value
    for (const [key, value] of Object.entries(v.importSelected || {})) if (id(key) && Array.isArray(value) && value.length <= 20 && value.every(id)) result.importSelected![key] = value
    for (const [key, value] of Object.entries(v.imports || {}).slice(0,2000)) if (id(key) && Array.isArray(value) && value.length <= 100 && value.every(s => typeof s === 'string' && s.length < 100)) result.imports[key] = value
    return result
  } catch { return newAttachmentContext(workspace) }
}
export function changeAttachmentConversation(meta: AttachmentContext, action: string, index: number | undefined, archiveCurrent: boolean) {
  if (action === 'delete' && index !== undefined) meta.history.splice(index,1)
  if (action !== 'new' && action !== 'switch') return
  const previous = meta.current
  meta.current = action === 'switch' && index !== undefined ? meta.history.splice(index,1)[0] || crypto.randomUUID() : crypto.randomUUID()
  if (archiveCurrent) meta.history.push(previous)
}
export function projectObjects(text: string): string[] {
  const p = JSON.parse(text)
  return [...(p.maps || []).flatMap((m: { layers?: {id: number}[] }, index: number) => (m.layers || []).map(l => `${index}:${l.id}`)), ...(p.tables || []).map((t: {id:number}) => `table:${t.id}`)]
}
