import './draft-db.js'
export function editPieces(base, text) {
  let first = 0, tail = 0
  const shortest = Math.min(base.length, text.length)
  while (first < shortest && base.charCodeAt(first) === text.charCodeAt(first)) first++
  while (tail < shortest-first && base.charCodeAt(base.length-tail-1) === text.charCodeAt(text.length-tail-1)) tail++
  const end = text.length-tail, pieces = []
  if (first) pieces.push([0,first])
  if (end-first <= 32768) {
    if (end > first) pieces.push(text.slice(first,end))
  } else {
    // Synchronize again after disjoint edits; unchanged rasters and feature arrays
    // are references even when an insertion shifts their offsets.
    const anchors = new Map()
    for (let i=first; i+32<=base.length-tail; i+=2048) anchors.set(base.slice(i,i+32),i)
    let literal = first, pos = first
    while (pos+32 <= end) {
      const source = anchors.get(text.slice(pos,pos+32))
      if (source === undefined) { pos++; continue }
      if (pos>literal) pieces.push(text.slice(literal,pos))
      let length = 32
      while (pos+length<end && source+length<base.length && text.charCodeAt(pos+length)===base.charCodeAt(source+length)) length++
      pieces.push([source,length])
      pos += length
      literal = pos
    }
    if (literal<end) pieces.push(text.slice(literal,end))
  }
  if (tail) pieces.push([base.length-tail,tail])
  return pieces
}
async function recoveryWorker() {
  if (!navigator.serviceWorker) return null
  const registration = await navigator.serviceWorker.register('/jwzt/recovery/draft-worker.js')
  if (registration.active) return registration.active
  const pending = registration.installing || registration.waiting
  if (!pending) return null
  return new Promise((resolve,reject) => {
    const changed = () => {
      if (pending.state === 'activated') resolve(pending)
      if (pending.state === 'redundant') reject(Error('本机草稿服务未能启动'))
    }
    pending.addEventListener('statechange',changed)
    changed()
  })
}
export async function openDraft(writer) {
  const scope = location.pathname.split('/')[4].split('.')[0]
  const prefix = 'jwzt.edit.' + scope + '.'
  const records = await globalThis.jwztDraftRecords(scope)
  const worker = await recoveryWorker().catch(()=>null)
  function clear(id = writer, time = Infinity) {
    const journal = JSON.parse(localStorage.getItem(prefix+id) || 'null')
    if (journal && journal.time <= time) localStorage.removeItem(prefix+id)
    return records.remove(id,time)
  }
  return {
    async read(project, previousText) {
      const copies = new Map((await records.list()).map(value=>[value.writer,value]))
      const journals = Object.keys(localStorage).filter(key=>key.startsWith(prefix))
      for (const key of journals) {
        const id = key.slice(prefix.length), journal = JSON.parse(localStorage.getItem(key))
        if (journal.waiting) {
          // Another document can mount before WebKit finishes the worker write.
          for (let attempt=0; (copies.get(id)?.time ?? -1) < journal.time; attempt++) {
            if (journal.dismissed || attempt >= 40) {
              if (journal.dismissed) copies.delete(id)
              else copies.set(id,{writer:id,time:journal.time,unavailable:true})
              break
            }
            await new Promise(resolve=>setTimeout(resolve,100))
            const copy = (await records.list()).findLast(item=>item.writer===id)
            if (copy) copies.set(id,copy)
          }
          continue
        }
        if ((copies.get(id)?.time ?? -1) >= journal.time) continue
        const source = journal.base === project.hash ? project.text : await previousText(journal.base)
        const text = journal.pieces.map(part=>typeof part === 'string' ? part : source.slice(part[0],part[0]+part[1])).join('')
        copies.set(id,{writer:id,base:journal.base,text,time:journal.time})
      }
      return [...copies.values()]
    },
    onClose(project,text) {
      const value = {base:project.hash,time:performance.timeOrigin+performance.now(),text}
      try {
        const pieces = editPieces(project.text,text)
        localStorage.setItem(prefix+writer,JSON.stringify({base:value.base,time:value.time,pieces}))
      } catch (error) {
        // IndexedDB writes initiated by a closing document may be abandoned.
        // The worker owns the transaction when a large edit exceeds Web Storage.
        if (worker) worker.postMessage({writer,value})
        // A small marker lets the reopening page wait for a large draft.
        try { localStorage.setItem(prefix+writer,JSON.stringify({waiting:true,time:value.time})) }
        catch { /* The origin may have exhausted even its marker quota. */ }
        if (!worker) return records.put(writer,value)
      }
    },
    dismiss(id,time) {
      const journal = JSON.parse(localStorage.getItem(prefix+id) || 'null')
      if (journal?.waiting && journal.time === time) localStorage.setItem(prefix+id,JSON.stringify({...journal,dismissed:true}))
    },
    write:value=>records.put(writer,{...value,time:performance.timeOrigin+performance.now()}),
    clear,
  }
}
