// No fetch handler. A message extends only this local draft write past panel teardown.
importScripts('./draft-db.js')
self.addEventListener('message', event => {
  const url = new URL(event.source?.url || self.location.href)
  const route = /^\/jwzt\/local\/[a-f0-9-]{36}\/([a-f0-9]{32})\.[a-f0-9]{32}\/site\/(?:index\.html)?$/.exec(url.pathname)
  const {writer, value} = event.data || {}
  if (url.origin !== self.location.origin || !route || !/^[a-f0-9-]{36}$/.test(writer) ||
      typeof value?.text !== 'string' || !/^[a-f0-9]{64}$/.test(value.base)) return
  event.waitUntil((async () => {
    const records = await self.jwztDraftRecords(route[1])
    try { await records.put(writer,value) } finally { records.close() }
  })())
})
