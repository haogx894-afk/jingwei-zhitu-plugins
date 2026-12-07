// Also loaded by the local recovery worker after the panel goes away.
globalThis.jwztDraftRecords = async function(scope) {
  const db = await new Promise((resolve,reject) => {
    // The host window survives when the user closes only the GIS tab.
    let factory = indexedDB
    try { if (globalThis.top) factory = globalThis.top.indexedDB } catch { /* separate origin */ }
    const open = factory.open('jwzt-final-drafts',1)
    open.onupgradeneeded = () => open.result.createObjectStore('entries')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  function request(mode,work) {
    const tx = db.transaction('entries',mode)
    const op = work(tx.objectStore('entries'))
    return new Promise((resolve,reject) => {
      tx.oncomplete = () => resolve(op.result)
      tx.onabort = () => reject(tx.error || Error('本机草稿写入失败'))
    })
  }
  return {
    put:(writer,value) => request('readwrite', store => {
      const key = [scope,writer,value.time]
      store.delete(IDBKeyRange.bound([scope,writer],key))
      return store.put({...value,writer},key)
    }),
    remove:(writer,time)=>request('readwrite',store=>store.delete(IDBKeyRange.bound([scope,writer],[scope,writer,time]))),
    list:()=>request('readonly',s=>s.getAll(IDBKeyRange.bound([scope],[scope,[]]))),
    close:()=>db.close(),
  }
}
