import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../components/native-site/native-site.css'
import Workbench from '../components/workbench/Workbench'
import type { Host } from '../components/workbench/types'
import { workspaceTitle } from '../components/native-site/workspaceTitle'
import { rpc, manual, flush, panelState, editProject, detail, exportFigure, projectTitle } from './app.js'
import { inspectSkill, downloadSkill } from './skills'
import './panel.css'

const click = (id:string) => document.getElementById(id)!.click()
const frame = document.querySelector<HTMLIFrameElement>('#engine')!
const files = {inspect:inspectSkill,download:downloadSkill}
function Panel() {
  const [state,setState]=useState(panelState)
  const [dark,setDark]=useState(false)
  useEffect(()=>{
    const appearance=(event:MessageEvent)=>{
      if (event.origin!==location.origin || event.source!==frame.contentWindow) return
      const data=event.data
      if (data?.rustgis!=='appearance' || typeof data.dark!=='boolean') return
      const site=document.querySelector<HTMLElement>('.native-site')!
      site.dataset.nativeTheme=data.dark?'dark':'light'
      setDark(data.dark)
    }
    window.addEventListener('message',appearance)
    return ()=>window.removeEventListener('message',appearance)
  },[])
  const [title,setTitle]=useState('经纬知图工作区')
  useEffect(()=>{
    const sync=()=>{
      const next=panelState()
      document.getElementById('workbench-controls')!.inert=!next.ready || next.busy
      setState(next)
    }
    const observer=new MutationObserver(sync)
    for (const id of ['cover','status']) observer.observe(document.getElementById(id)!,{attributes:true,childList:true,subtree:true})
    sync()
    return ()=>observer.disconnect()
  },[])
  const host=useMemo(()=>{
    if (!state.workspace) return null
    let inTransaction=false, epoch=0
    const transaction=async(fn:()=>Promise<void>)=>editProject(async()=>{
      inTransaction=true; epoch++
      try { await fn() } finally { inTransaction=false; epoch++ }
    })
    return {
      workspace:state.workspace, revision:()=>panelState().revision, flush:()=>manual(flush),
      engineActivity:()=>({busy:panelState().busy,epoch}),
      snapshot:()=>rpc('ui.hostSnapshot'), preview:()=>rpc('ui.hostPreview'),
      workbench:(params={})=>rpc('ui.hostWorkbench',params),
      assistantSnapshot:()=>rpc('ui.assistant.inspect'),
      assistantPane:async()=>({open:false}),
      assistantAction:async (params:Record<string,unknown>)=>{
        const text=String(params.text||'')
        const panel=window.frameElement as (Element & {jwztDraft?:(workspace:string,text:string)=>boolean})|null
        if (!panel?.jwztDraft?.(state.workspace,text)) detail('复制到当前玻尔科学空间对话',text)
        return {submitted:false}
      },
      async setTheme(value:boolean) {
        await rpc('ui.theme',{dark:value})
        document.querySelector<HTMLElement>('.native-site')!.dataset.nativeTheme=value?'dark':'light'
        setDark(value)
      },
      async commandSearch() {frame.contentWindow?.focus();frame.contentDocument?.getElementById('rustgis_canvas')?.focus();return rpc('ui.commandSearch')},
      downloadProject:async()=>click('backup'),
      importMaterial:(name:string,bytes:number[])=>transaction(()=>rpc('ui.hostImport',{name,bytes})),
      importProject:(text:string)=>transaction(()=>rpc('ui.hostRestore',{text})),
      transaction,
      async command(command:string,params:Record<string,unknown>,readOnly=false) {
        if (readOnly && command==='labels.fonts') return rpc('ui.hostFonts',params)
        if (readOnly && command==='layout.inspect') return rpc('ui.hostLayoutInspect',params)
        const execute=()=>rpc('ui.hostCommand',{command,params})
        if (inTransaction || readOnly) return execute()
        let result
        await transaction(async()=>{result=await execute()})
        return result
      },
      exportFigure:(target:string,format:string,dpi?:number)=>manual(()=>exportFigure({target,format,dpi})),
    }
  },[state.workspace])
  useEffect(()=>{
    if (!state.ready) return
    setTitle(workspaceTitle(projectTitle()))
  },[state.ready,state.revision])
  const help=()=>detail('玻尔科学空间本机工作台','本机工程与当前玻尔科学空间会话绑定。打开工程菜单可导入数据、保存工程和下载备份。账号和模型额度由玻尔科学空间管理。')
  return <><div id="workbench-controls"><Workbench host={host as Host|null} ready={state.ready} dark={dark} title={title} saved={state.saved}
    projectActions={{current:state.workspace,busy:state.busy,localSession:true,recent:[],onData:()=>click('import'),
      onImport:()=>click('restore'),onSwitch:help,onNew:help,onRename:async()=>{
        const name=window.prompt('工程名称',title)?.trim()
        if(name) try {await editProject(()=>rpc('ui.hostRenameProject',{name}));setTitle(name)} catch(e){detail('重命名失败',String(e))}
      }}}
    onProjects={help} onSave={()=>click('save')} onMaterials={()=>click('import')} onAccount={help}
    onConnection={help} onExports={()=>click('history')} local={{versions:()=>click('versions'),skillFiles:files}}/></div>
    {state.blocked && <button className="backup-recovery" onClick={()=>click('backup')}>下载当前工程备份</button>}</>
}
createRoot(document.getElementById('panel')!).render(<Panel/>)
