import { parse } from 'yaml'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { download, type Skill } from '../components/workbench/types'
const limit = 5 * 1024 * 1024
export function metadata(text: string) {
  const header = /^\uFEFF?---[^\S\n]*\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!header) throw Error('SKILL.md 缺少 YAML 文件头')
  const m = parse(header[1], {maxAliasCount:0})
  if (typeof m?.name!=='string' || m.name.length>64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.name) ||
      typeof m.description!=='string' || !m.description.trim()) throw Error('请填写有效的 name 和 description')
  return m
}
export async function inspectSkill(form: FormData) {
  const files = form.getAll('files') as File[]
  const file = form.get('file') as File | null
  const entries = new Map<string,Uint8Array>()
  let total=0, count=0
  function check(path:string, size:number) {
    if (path.includes('\\') || path.split('/').some(p=>!p || p.startsWith('.')) || path.includes('\0')) throw Error('Skill 文件路径无效')
    total+=size
    if (++count>100 || total>limit) throw Error('Skill 超过 100 个文件或 5 MiB')
  }
  if (file && /\.zip$/i.test(file.name)) {
    if (file.size>limit) throw Error('ZIP 超过 5 MiB')
    const entriesInZip=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:e=>{
      if (e.name.endsWith('/')) return false
      check(e.name,e.originalSize)
      return true
    }})
    for (const [path,data] of Object.entries(entriesInZip)) entries.set(path,data)
  } else {
    for (const f of file?[file]:files) {
      const name=file?'SKILL.md':f.name
      check(name,f.size)
      entries.set(name,new Uint8Array(await f.arrayBuffer()))
    }
  }
  const roots=[...entries.keys()].filter(path=>path.split('/').at(-1)==='SKILL.md')
  if (roots.length!==1) throw Error('需要一个 SKILL.md')
  const text=new TextDecoder('utf-8',{fatal:true}).decode(entries.get(roots[0]))
  const meta=metadata(text), prefix=roots[0].slice(0,-8)
  if (prefix && prefix.split('/').at(-2)!==meta.name) throw Error('文件夹名须与 Skill 的 name 一致')
  const resources:Record<string,string>=Object.create(null)
  for (const [path,bytes] of entries) {
    if (path===roots[0]) continue
    if (!path.startsWith(prefix)) throw Error('资源必须位于 Skill 文件夹内')
    let raw=''
    for (let i=0;i<bytes.length;i+=16384) raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
    resources[path.slice(prefix.length)]=btoa(raw)
  }
  return {metadata:meta,text,resources}
}
export function downloadSkill(s:Skill) {
  if (!s.resource_paths.length) return download(new Blob([s.text||''],{type:'text/markdown'}),'SKILL.md')
  const files:Record<string,Uint8Array>=Object.create(null)
  files[s.name+'/SKILL.md']=strToU8(s.text||'')
  for (const [path,encoded] of Object.entries(s.resources||{}))
    files[s.name+'/'+path]=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))
  download(new Blob([new Uint8Array(zipSync(files))],{type:'application/zip'}),s.name+'.zip')
}
