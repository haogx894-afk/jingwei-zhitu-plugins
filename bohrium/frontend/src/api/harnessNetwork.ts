/** Exact approved-address reads. No ambient credentials, redirects or automatic retries. */
export async function fetchBounded(url: string, maxBytes: number, signal: AbortSignal) {
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal })
  if (!response.ok) throw Error(`取数失败（HTTP ${response.status}）`)
  const declared = Number(response.headers.get('content-length'))
  if (declared > maxBytes) throw Error(`响应超过 ${maxBytes / 1048576} MiB 预算`)
  const reader = response.body?.getReader()
  if (!reader) throw Error('响应没有正文')
  const chunks: Uint8Array[] = []; let size = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      if (size > maxBytes) throw Error(`响应超过 ${maxBytes / 1048576} MiB 预算`)
      chunks.push(part.value)
    }
  } finally { await reader.cancel() }
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}
