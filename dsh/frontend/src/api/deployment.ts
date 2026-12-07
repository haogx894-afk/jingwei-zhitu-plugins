/** The standalone site uses the root; the Harness build lives in a reserved namespace. */
export const SERVICE_PREFIX = import.meta.env.MODE === 'harness' ? '/jwzt' : ''
export const SITE_BASENAME = import.meta.env.MODE === 'harness' ? '/jwzt/site' : '/'
export const HARNESS_MODE = import.meta.env.MODE === 'harness'
// Per document, never persisted or included in a project/model payload.
export const HARNESS_CLIENT = HARNESS_MODE ? crypto.randomUUID() : ''
export function deploymentHeaders(initial?: HeadersInit) {
  const headers = new Headers(initial)
  if (HARNESS_MODE) headers.set('X-Jwzt-Client', HARNESS_CLIENT)
  return headers
}
export const siteAsset = (path: string) => import.meta.env.BASE_URL + path.replace(/^\//, '')
