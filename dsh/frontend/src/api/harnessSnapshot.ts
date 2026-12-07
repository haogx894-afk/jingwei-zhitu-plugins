/** The Harness uses the same gzip budgets as normal website project saves. */
export async function harnessSnapshot(text: string) {
  const source = new Blob([text], { type: 'application/json' })
  if (source.size > 256 * 1024 * 1024) throw Error('工程解压后超过 256 MiB 保存预算，候选未提交')
  if (source.size < 1024 * 1024) return { text }
  const compressed = await new Response(source.stream().pipeThrough(new CompressionStream('gzip'))).blob()
  if (compressed.size > 32 * 1024 * 1024) throw Error('压缩工程超过 32 MiB 传输预算，候选未提交')
  const bytes = new Uint8Array(await compressed.arrayBuffer())
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)))
  return { text_gzip_base64: btoa(parts.join('')) }
}
