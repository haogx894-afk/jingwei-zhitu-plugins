
// Adapter for the shared React workbench. Keep one engine, job lock and session binding.
export { rpc, manual, flush, exportFigure, api, detail }
let detailRevision, savedTitle, rasterStyles
function savedDetails() {
  if (project?.text && project.revision !== detailRevision) {
    const saved = JSON.parse(project.text)
    savedTitle = saved.name
    rasterStyles = saved.maps.map(map => new Map(map.layers.filter(layer => layer.raster).map(layer => [layer.id,layer.raster.style])))
    detailRevision = project.revision
  }
}
export function projectTitle() { savedDetails(); return savedTitle }
export const panelState = () => ({ ready: ready && !blocked, blocked, busy:busy && !currentJob?.observing, revision: project?.revision,
  workspace: sessionId, saved: $('status').textContent })
export async function editProject(work) {
  return manual(async () => {
    await flush()
    const original = lastText
    manualCandidate = true
    try { await work() }
    catch (error) {
      await rpc('ui.hostRestore', {text:original})
      throw error
    }
    finally { manualCandidate = false }
    markDirty(true); await flush('手动修改前')
  })
}

function appendVersionForm() {
  const form=document.createElement('form'), field=document.createElement('input'), button=document.createElement('button')
  field.placeholder='版本名称'; field.setAttribute('aria-label','版本名称'); field.required=true; field.maxLength=100
  button.textContent='保留当前版本'
  form.append(field,button)
  const feedback=document.createElement('p')
  feedback.setAttribute('role','status')
  form.onsubmit=async(event)=>{
    event.preventDefault(); button.disabled=true
    try {
      await manual(async()=>{
        await flush()
        await api('workbench',{op:'version',revision:project.revision,name:field.value.trim()||'图稿版本'})
      })
      $('detail').close(); $('versions').click()
    } catch (error) { feedback.textContent=error.message; button.disabled=false }
  }
  $('detail-body').append(form,feedback)
}

click('versions', () => manual(async () => {
  await flush()
  const {versions}=await api('versions')
  detail('版本与复现','')
  appendVersionForm()
  for (const version of versions.slice().reverse()) {
    const row=document.createElement('p'), compare=document.createElement('button')
    row.textContent=version.name+' · 修订 '+version.revision+' · '+version.created_at+' '
    compare.textContent='与当前比较'
    compare.onclick=async()=>{
      try {
        const result=await api('diff',{before:version.id})
        $('detail').close(); detail('版本差异',result)
      } catch (error) { status(error.message,true) }
    }
    row.append(compare); $('detail-body').append(row)
  }
  if (!versions.length) $('detail-body').append('尚无命名版本。修改工程时会自动保留。')
}))
