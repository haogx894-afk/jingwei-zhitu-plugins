// Installed in the same-origin GIS frame by the scoped relay. The WASM renderer
// creates the Blob, attaches a named anchor, and returns synchronously. Keep
// the Blob itself so a desktop WebView need not fetch a temporary download URL.
export function installLayoutFileBridge() {
  let active
  const createURL = URL.createObjectURL
  const click = HTMLAnchorElement.prototype.click

  URL.createObjectURL = function (blob) {
    const url = createURL.call(this, blob)
    if (active && blob instanceof Blob && blob.type === 'application/octet-stream') active.blobs.set(url, blob)
    return url
  }
  function capture(anchor) {
    if (!active || !(anchor instanceof HTMLAnchorElement) || anchor.download !== active.name) return false
    const blob = active.blobs.get(anchor.href)
    if (!blob) return false
    active.file = new File([blob], active.name, {type: active.mime})
    return true
  }
  HTMLAnchorElement.prototype.click = function () {
    if (!capture(this)) return click.call(this)
  }
  document.addEventListener('click', event => {
    if (capture(event.target)) { event.preventDefault(); event.stopImmediatePropagation() }
  }, true)

  window.jwztBeginLayoutFile = function (name, mime) {
    if (active) throw Error('已有布局正在导出')
    const job = {name, mime, blobs:new Map(), file:null}
    const collect = records => {
      for (const record of records) for (const node of record.addedNodes) capture(node)
    }
    const observer = new MutationObserver(collect)
    observer.observe(document.body, {childList:true})
    active = job
    return {
      finish() {
        collect(observer.takeRecords())
        if (!job.file?.size) throw Error('布局渲染已返回，但引擎未交付所选布局文件')
        return job.file
      },
      close() {
        observer.disconnect()
        if (active === job) active = undefined
        job.blobs.clear()
        job.file = null
      }
    }
  }
}
