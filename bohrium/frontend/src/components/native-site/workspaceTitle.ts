/** Present former generated workspace names with the current brand, without rewriting saved user data. */
export function workspaceTitle(title?: string | null): string {
  if (!title?.trim() || /^RustGIS\s*(?:原生)?工作(?:区|台)$/u.test(title.trim())) return '经纬知图工作区'
  return title
}
