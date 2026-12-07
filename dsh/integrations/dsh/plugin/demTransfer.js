/** Transfer one already-approved immutable S3 asset. No URL discovery or command replay. */
export async function readDemAsset(url, response, fetchAsset, signal, account) {
  const max = 64 * 1024 * 1024
  const size = Number(response.headers.get('content-length'))
  const etag = response.headers.get('etag')
  if (size > max) { await response.body?.cancel(); throw Object.assign(Error('DEM 单资产超过 64 MiB'), { status: 413 }) }
  async function read(body, limit, consume) {
    const reader = body?.getReader()
    if (!reader) throw Error('DEM 下载没有正文')
    let total = 0
    try {
      for (;;) {
        signal.throwIfAborted()
        const part = await reader.read(); if (part.done) break
        total += part.value.length
        if (total > limit) throw Object.assign(Error('DEM 响应超过文件或分块预算'), { status: 413 })
        account(part.value.length); consume(part.value)
      }
    } finally { await reader.cancel().catch(() => undefined) }
    return total
  }
  // Public Copernicus COGs support byte ranges. Preserve the exact object version
  // with If-Match + ETag, and require every returned interval and byte count.
  if (size > 8 * 1024 * 1024 && Number.isSafeInteger(size) && response.headers.get('accept-ranges') === 'bytes' && etag && !etag.startsWith('W/')) {
    await response.body?.cancel()
    const stop = new AbortController(), rangedSignal = AbortSignal.any([signal, stop.signal])
    const bytes = new Uint8Array(size), chunk = 1024 * 1024
    let next = 0
    const worker = async () => {
      while (next < size) {
        rangedSignal.throwIfAborted()
        const start = next, end = Math.min(size, start + chunk) - 1; next = end + 1
        // Retry only transport failures for this exact immutable byte interval.
        // Partial bytes still consume the original grant's total download budget.
        for (let attempt = 0; ; attempt++) {
          try {
            const r = await fetchAsset(url, { redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: rangedSignal,
              headers: { Range: `bytes=${start}-${end}`, 'If-Match': etag } })
            if (r.status !== 206 || r.headers.get('content-range') !== `bytes ${start}-${end}/${size}` || r.headers.get('etag') !== etag) {
              await r.body?.cancel(); throw Error('DEM 分块响应或版本不匹配，未导入')
            }
            let offset = start
            const count = await read(r.body, end - start + 1, part => { bytes.set(part, offset); offset += part.length })
            if (count !== end - start + 1) throw Error('DEM 分块不完整，未导入')
            break
          } catch (error) {
            const transport = error instanceof TypeError && ['fetch failed', 'terminated'].includes(error.message)
            if (rangedSignal.aborted || !transport || attempt >= 2) throw error
          }
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(8, Math.ceil(size / chunk)) }, () => worker().catch(error => { stop.abort(error); throw error })))
    const failed = results.find(r => r.status === 'rejected')
    if (failed) throw failed.reason
    signal.throwIfAborted()
    return bytes
  }
  const chunks = []
  const total = await read(response.body, max, part => chunks.push(part))
  if (size && total !== size) throw Error('DEM 文件不完整，未导入')
  return Buffer.concat(chunks, total)
}
