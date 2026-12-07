(() => {
  const ns = 'jwzt.local.' + new URLSearchParams(location.search).get('workspace') + '.'
  const get = Storage.prototype.getItem, set = Storage.prototype.setItem, remove = Storage.prototype.removeItem
  const scoped = key => String(key).startsWith('rustgis.') ? ns + key : key
  Storage.prototype.getItem = function(k) { return get.call(this, scoped(k)) }
  Storage.prototype.setItem = function(k, v) { return set.call(this, scoped(k), v) }
  Storage.prototype.removeItem = function(k) { return remove.call(this, scoped(k)) }
  localStorage.setItem('rustgis.language', 'zh')
  let exporting = null
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== parent) return
    if (e.data?.nativeGIS === 'prepare-export') exporting = e.data
    if (e.data?.nativeGIS === 'cancel-export' && exporting?.id === e.data.id) exporting = null
  })
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function() {
    const job = exporting
    if (job && this.download.toLowerCase().endsWith('.' + job.format) && this.href.startsWith('blob:')) {
      exporting = null
      fetch(this.href).then(r => r.arrayBuffer()).then(bytes => parent.postMessage({ nativeGIS: 'export', id: job.id, bytes }, location.origin, [bytes]))
        .catch(e => parent.postMessage({ nativeGIS: 'export-error', id: job.id, error: e.message }, location.origin))
      return
    }
    return click.call(this)
  }
  for (const name of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(name, () => parent.postMessage({ jwztLocal: 'dirty' }, location.origin), { passive: true })
})()
