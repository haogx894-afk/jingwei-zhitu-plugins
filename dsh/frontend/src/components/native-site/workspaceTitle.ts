/** Present former generated workspace names with the current brand, without rewriting saved user data. */
export function workspaceTitle(title?: string | null): string {
  if (!title?.trim() || /^RustGIS\s*(?:原生)?工作(?:区|台)$/u.test(title.trim())) return '经纬知图工作区'
  return title
}

export type WorkspaceSummary = {
  id: string; title: string; updated_at: string; project_revision: number;
  dsh_session_title?: string | null; dsh_session_id?: string | null; manually_named?: boolean
}

/** DSH labels are for display. The saved GIS project and its filename keep their own names. */
export function displayWorkspaceTitle(item: WorkspaceSummary | undefined, inHarness: boolean): string {
  const title = workspaceTitle(item?.title)
  if (!item || !inHarness || item.manually_named || !['未命名工程', '经纬知图工作区'].includes(title)) return title
  if (item.dsh_session_title?.trim()) return item.dsh_session_title.trim()
  const date = item.updated_at.substring(0, 10)
  return `工程 · ${date} · ${item.id.slice(0, 8)}`
}
