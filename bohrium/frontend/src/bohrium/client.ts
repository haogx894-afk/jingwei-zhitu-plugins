import { api as control } from './app.js'
import { defaults } from '../components/workbench/types'
import { metadata } from './skills'
export const apiError=async(response:Response,message:string)=>Error((await response.json().catch(()=>({}))).detail||message)
export const api={
  async get<T>(path:string):Promise<T> {
    const url=new URL(path,location.origin), tail=url.pathname.split('/').at(-1)!
    if (path==='/gis/preferences') return {...defaults,theme:'light',mode:'professional',...await control('workbench',{op:'preferences'})}
    if (path==='/gis/skills'||url.pathname.startsWith('/gis/skills/')) return control('workbench',{op:'skills',id:tail==='skills'?undefined:tail,version:Number(url.searchParams.get('version'))||undefined})
    if (tail==='workbench') return control('workbench',{op:'settings'})
    throw Error('此项需要服务版工作台')
  },
  async put<T>(path:string,value:Record<string,any>):Promise<T> {
    if (path.endsWith('/workbench') || path==='/gis/preferences') return control('workbench',{op:path.endsWith('/workbench')?'save-settings':'save-preferences',value})
    return saveSkill(path,value)
  },
  async post<T>(path:string,value:Record<string,any>):Promise<T> {
    if (path.endsWith('/versions')) return control('workbench',{op:'version',revision:value.expected_revision,name:value.name})
    return saveSkill(path,value)
  },
}
function saveSkill(path:string,payload:Record<string,any>) {
  if (path!=='/gis/skills' && !path.startsWith('/gis/skills/')) throw Error('此项需要服务版工作台')
  const frontmatter=metadata(payload.text)
  return control('workbench',{op:'save-skill',id:path.split('/')[3],expected:payload.expected_version,
    value:{frontmatter,text:payload.text,name:frontmatter.name,description:frontmatter.description,
      title:frontmatter.metadata?.['jwzt-display-name']||frontmatter.name, category:frontmatter.metadata?.['jwzt-category']||'其他',
      resources:payload.resources,resource_paths:Object.keys(payload.resources||{})}})
}
