const currentId = id => id==='builtin:dsh-smart-charts' ? 'builtin:map-grouped-statistics' : id
const currentPin = pin => pin ? {...pin,id:currentId(pin.id)} : pin
export function currentSettings(settings={}) {
  return {...settings,skill:currentPin(settings.skill),figure_skill:currentPin(settings.figure_skill)}
}
export function currentPreferences(preferences={}) {
  return {...preferences,recent_skills:preferences.recent_skills?.map(currentId) || []}
}
// Skill text and resources are documents. They are never executed by the workbench.
export function builtinSkill(entry) {
  const metadata = {name:entry.name, description:entry.description,
    metadata:{'jwzt-display-name':entry.title,'jwzt-category':entry.category==='参考'?'其他':entry.category}}
  const header = Object.entries(metadata).map(([key,value])=>key+': '+JSON.stringify(value)).join('\n')
  return { id:'builtin:'+entry.name, name:entry.name, title:entry.title, description:entry.description,
    category:metadata.metadata['jwzt-category'], version:1, builtin:true, frontmatter:metadata,
    text:'---\n'+header+'\n---\n\n'+entry.content, source:entry.source, resources:{}, resource_paths:[] }
}
export function skillView(builtins, state, id, version) {
  const personal = state.personal || []
  if (!id) {
    const latest = new Map([...builtins,...personal].map(skill=>[skill.id,skill]))
    return {selected:currentPin(state.settings?.skill) || null,items:[...latest.values()].map(({text,frontmatter,resources,...summary})=>summary)}
  }
  const found = [...builtins,...personal].reverse().find(s=>s.id===currentId(id) && (!version || s.version===version))
  if (!found) throw Error('当前工程没有此版本的 Skill')
  return found
}
