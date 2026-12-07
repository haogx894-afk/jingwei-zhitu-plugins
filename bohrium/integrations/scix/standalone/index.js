import { createReadStream } from 'node:fs'
import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { createStore, projectKey } from './store.js'
import { createControl } from './control.js'
import { sessionService, platformIdentity } from './scix-session.js'
import { registerTools, guide } from './tools.js'
import { readApprovedFile, selectAttachment } from './chat-attachment.js'
import { panelConnections } from './panel-connect.js'
import { networkPolicy, requestNetwork } from './site/network-approval.js'
import { builtinSkill, skillView, currentSettings, currentPreferences } from './skill-library.js'
import { randomUUID } from 'node:crypto'
import { recoveryCandidate } from './migration.js'

export const inject = ['webServer','connection','sessions','tools','skills','approval','credentials']
const base = fileURLToPath(new URL('./', import.meta.url))
const mime = {'.js':'application/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.webmanifest':'application/manifest+json'}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
function json(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(body))
}
async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw Error('需要 JSON 请求')
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 300 * 1024 * 1024) throw Error('工程超过本机保存上限')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}
export function runtime(ctx, {directory = join(homedir(),'Library','Application Support','jwzt-scix'), identity = platformIdentity(ctx, directory)} = {}) {
  // Used only to identify existing .workspace files from the service edition.
  const namespace = process.env.JWZT_BACKEND_URL || 'http://127.0.0.1:7302'
  const service = sessionService({backend:namespace, directory, identity, session:id=>ctx.sessions.get(id),
    stored: async id => (await ctx.get('brainStore')?.readSession(id))?.id === id,
    fetcher: () => { throw Error('独立版不访问 GIS 服务') }})
  const store = createStore(join(directory,'local-projects'))
  const builtins=JSON.parse(readFileSync(join(base,'site/cartography-skills.json'),'utf8')).map(builtinSkill)
  const controllers = new Map()
  const panels=panelConnections()
  async function controller(p) {
    if (!controllers.has(p.scope)) controllers.set(p.scope, store.recover(projectKey(p.scope)).then(()=>createControl({
      store, keyFor:()=>projectKey(p.scope), sessionExists:id=>id===p.chatId,
      approval:r=>requestNetwork(ctx.approval,r), commandTool:'jwzt_command',
    })).catch(e=>{controllers.delete(p.scope);throw e}))
    return controllers.get(p.scope)
  }
  async function tool(exec, fn) {
    const live = exec.agent?.session
    const p = await service.scoped({id:'tool',signal:exec.signal},live?.id)
    await p.check(live)
    const result = await fn(await controller(p), p)
    await p.check(live)
    return result
  }
  const tools = {
    execute(op,exec) { return tool(exec,async(c,p)=>{
      if (op.kind === 'command' && op.command==='layer.addData') throw Error('本机路径请在工作台「导入数据」选择；聊天附件可用 jwzt_import_attachment。')
      if (op.kind === 'command' && op.command==='project.save') throw Error('工作台已自动保存到本机，可在面板点「保存」或下载工程备份。')
      if (op.kind !== 'export') return c.execute(op,exec)
      let timer,setProgress
      const progress = new Promise(resolve=>{setProgress=resolve})
      const execution = c.execute(op,exec,id=>{
        timer=setTimeout(()=>{c.exportStatus(p.chatId,id).then(setProgress,()=>setProgress({execution_id:id,status:'unknown'}))},8000)
      })
      try { return await Promise.race([execution,progress]) } finally { clearTimeout(timer) }
    }) },
    skill(id,version,exec) { return tool(exec,async (_c,p)=>skillView(builtins,await store.workbenchState(projectKey(p.scope)),id,version)) },
    connect(exec) { return tool(exec,(c,p)=>panels.connect(c,p,exec)) },
    status(id,exec) { return tool(exec,(c,p)=>c.exportStatus(p.chatId,id)) },
    importAttachment(filename,exec) { return tool(exec, async(c,p)=>{
      const binding = c.binding(p.chatId)
      if (!binding) throw Error('请打开本会话的经纬知图')
      const ref = await selectAttachment(ctx.get('brainStore'),p.chatId,filename)
      const outcome = await ctx.approval.request({agent:exec.agent,callId:exec.callId,toolName:'jwzt_import_attachment',
        reason:'将所选附件导入当前玻尔科学空间会话工程：'+ref.path+'（'+ref.size+' 字节）',signal:exec.signal})
      if (outcome !== 'allowed-once') throw Error('本次附件读取未获批准')
      await p.check(exec.agent.session)
      const bytes = await readApprovedFile(ref,exec.signal)
      await p.check(exec.agent.session)
      if (c.binding(p.chatId)!==binding) throw Error('工作台连接已变化，附件未导入')
      return c.execute({kind:'command',command:'layer.addDataBytes',params:{fileName:ref.name,data:bytes.toString('base64')},version_name:'导入 '+ref.name},exec)
    }) },
  }
  async function handle(req,res,transport) {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    try {
      const u = new URL(req.url,'http://localhost')
      if (req.headers['sec-fetch-site']==='cross-site' || req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) return json(res,403,{detail:'请从玻尔科学空间工作台访问'})
      if (req.method==='GET' && ['/jwzt/recovery/draft-worker.js','/jwzt/recovery/draft-db.js'].includes(u.pathname)) {
        res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-cache'})
        return res.end(await readFile(join(base,'site',u.pathname.split('/').pop())))
      }
      if (u.pathname==='/jwzt/open' || u.pathname==='/jwzt/listen') {
        const watch=u.pathname==='/jwzt/listen'
        const window=u.searchParams.get('window')
        if (req.method!==(watch?'GET':'POST') || !watch && req.headers['x-jwzt-panel']!=='1' || !/^[a-f0-9]{32}$/.test(window||'')) return json(res,400,{detail:'无效面板请求'})
        const p=await service.scoped(transport,u.searchParams.get('session'),window)
        if (watch) return json(res,200,{open:await panels.listen(p,transport.signal)})
        return json(res,200,{path:'/jwzt/local/'+p.chatId+'/'+p.route+'/site/'})
      }
      const m=/^\/jwzt\/local\/([a-f0-9-]{36})\/([a-f0-9]{32})\.([a-f0-9]{32})\/(.+)$/.exec(u.pathname)
      if (!m || !uuid.test(m[1])) return json(res,404,{detail:'路径不存在'})
      const p=await service.scoped(transport,m[1],m[3])
      if (p.scope!==m[2]) return json(res,403,{detail:'此页面属于其他账号或会话'})
      const path=m[4], key=projectKey(p.scope)
      if (path.startsWith('control/') && req.method==='POST') {
        const data=await body(req), action=path.slice(8)
        await p.check()
        if (data.sessionId!==p.chatId) throw Error('会话已切换，请重新打开工作台')
        const c=await controller(p)
        if (action==='workbench') {
          const binding=c.binding(p.chatId)
          if (!binding || binding.peer.id!==p.id || binding.clientId!==data.clientId) throw Error('工程连接已变化')
          let result
          const {op,value}=data
          if (op==='version') result=await store.retainVersion(key,data.revision,data.name)
          else if (op==='skills') result=skillView(builtins,await store.workbenchState(key),data.id,data.version)
          else if (op==='settings') result=currentSettings((await store.workbenchState(key)).settings)
          else if (op==='preferences') result=currentPreferences((await store.workbenchState(key)).preferences)
          else result=await store.updateWorkbench(key,state=>{
            if (op==='save-settings' || op==='save-preferences') {
              if (!value || typeof value!=='object' || Array.isArray(value) || JSON.stringify(value).length>65536) throw Error('工作台设置无效')
              if (op==='save-settings') for (const pin of [value.skill,value.figure_skill]) {
                if (pin) skillView(builtins,state,pin.id,pin.version)
              }
              return state[op.slice(5)]=value
            }
            if (op!=='save-skill' || !value || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value.name) ||
                typeof value.title!=='string' || typeof value.description!=='string' ||
                typeof value.text!=='string' || Buffer.byteLength(JSON.stringify(value))>8*1024*1024) throw Error('Skill 内容无效或过大')
            const previous=data.id && skillView(builtins,state,data.id,data.expected)
            if (previous?.builtin || data.id && skillView(builtins,state,data.id).version!==data.expected) throw Error('Skill 版本已变化')
            const skill={...value,id:previous?.id||randomUUID(),version:(previous?.version||0)+1,builtin:false}
            ;(state.personal??=[]).push(skill)
            return skill
          })
          await p.check()
          return json(res,200,result)
        }
        if (action==='initialize-local') {
          const binding=c.binding(p.chatId)
          if (!binding || binding.peer.id!==p.id || binding.clientId!==data.clientId) throw Error('工程连接已变化')
          if (!await p.selected() || await store.exists(key)) throw Error('本机工程已存在或无需迁移，请重新打开')
          const candidate=data.sourceHash ? await recoveryCandidate(directory,p) : null
          if (data.sourceHash && candidate?.sha256 !== data.sourceHash) throw Error('旧备份在恢复期间已变化')
          await p.check()
          await store.seed(key,candidate?.revision||1,candidate?.text??data.text)
          return json(res,200,await store.load(key))
        }
        if (action==='save' && await p.selected() && !await store.exists(key)) throw Error('请先完成旧工程恢复')
        const result=await c.handle(p,action,data)
        if (action==='start' && result.status==='running') result.hostApproval=networkPolicy(ctx.approval,ctx.sessions.get(p.chatId))
        if (action==='bind' && !result.project.text) result.migration=await recoveryCandidate(directory,p)
        await p.check()
        return json(res,200,result)
      }
      if (req.method!=='GET') return json(res,405,{detail:'请求方法无效'})
      if (path.startsWith('export/')) {
        const file=path.slice(7), bytes=await store.readExport(key,file)
        await p.check()
        const preview=u.searchParams.get('preview')==='1' && /\.(png|pdf)$/.test(file)
        res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'")
        res.writeHead(200,{'Content-Type':preview?(file.endsWith('.pdf')?'application/pdf':'image/png'):'application/octet-stream',
          'Content-Disposition':(preview?'inline':'attachment')+'; filename="'+file+'"'})
        return res.end(bytes)
      }
      const rel=path==='site/'?'site/index.html':path==='engine/'?'engine/index.html':path
      if (!/^(site|engine)\/(?:[\w.-]+\/)*[\w.-]+$/.test(rel) || rel.split('/').some(x=>x.startsWith('.'))) return json(res,404,{detail:'资源不存在'})
      const file=join(base,rel), info=await stat(file)
      if (!info.isFile()) throw Error('资源不存在')
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Content-Length':info.size})
      await pipeline(createReadStream(file),res)
    } catch(e) {
      if (res.headersSent) return res.destroy()
      json(res,e.code==='ENOENT'?404:e.status||400,{error:e.message,detail:e.message})
    }
  }
  return {handle,tools,dispose(){panels.dispose();service.dispose();for(const c of controllers.values())c.then(x=>x.dispose(),()=>{})}}
}
export function apply(ctx) {
  const r=runtime(ctx)
  const skills=JSON.parse(readFileSync(join(base,'site/cartography-skills.json'),'utf8'))
  registerTools(ctx,r.tools,skills)
  for (const skill of skills) ctx.skills.register({
    name:'jwzt-'+skill.name,source:'runtime',description:skill.title+'。'+skill.description,
    invocation:{modelInvocable:skill.category!=='参考',userInvocable:true},content:guide+'\n\n'+skill.content
  })
  ctx.skills.register({name:'jwzt-workbench',source:'runtime',description:'玻尔科学空间本机 GIS 制图工作台',content:guide})
  ctx.effect(()=>ctx.webServer.register({kind:'prefix',path:'/jwzt',auth:'required',handler(req,res){
    const a=ctx.connection.admit(req)
    if ('rejection' in a || a.peer.principal.kind!=='owner') {res.writeHead(a.rejection||403);return res.end()}
    return r.handle(req,res,a.peer)
  }}))
  ctx.effect(()=>()=>r.dispose())
}
