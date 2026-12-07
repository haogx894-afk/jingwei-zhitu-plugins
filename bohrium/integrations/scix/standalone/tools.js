import { registerTools as registerLocal } from './local-tools.js'
export const guide = '使用 jwzt_inspect、jwzt_discover、jwzt_describe、jwzt_command 操作当前玻尔科学空间会话的本机 GIS 工程。源数据保留，成功后报告实际修订和差异。执行制图任务前用 jwzt_skill 查看工程已选 Skill，并按所固定的版本读取。聊天附件用 jwzt_import_attachment，只读取允许一次的文件。布局导出用 jwzt_export，收到执行编号后用 jwzt_export_status 查询原任务。已有 DEM 可直接计算坡度。服务版 DEM 拼接、科研配方独立核验和云同步没有在本机运行。'
export function registerTools(ctx,control,skills=[]) {
  registerLocal({tools:{register(t) {
    ctx.tools.register({...t,name:t.name.replace('jwzt_local_', 'jwzt_'),
      description:t.description.replaceAll('本地体验','本机')})
  }}},control)
  const add = (name,description,properties,required,execute)=>ctx.tools.register({
    name,description,parameters:{type:'object',properties,required,additionalProperties:false},
    output:{schema:{type:'object',additionalProperties:true},render:(_args,v)=>[{type:'text',text:JSON.stringify(v)}]},execute
  })
  add('jwzt_connect','打开当前会话的经纬知图，并读取本机工程。',{},[],(_args,e)=>control.connect(e))
  add('jwzt_skill','列出当前工程的 Skill 及固定版本，或按 id 与版本读取全文。',{id:{type:'string'},version:{type:'integer',minimum:1}},[],async({id,version},e)=>{
    const result=await control.skill(id,version,e)
    if (!id) return result
    const {title,version:fixedVersion,text,source,resource_paths}=result
    return {id,title,version:fixedVersion,content:text,source,resource_paths}
  })
  add('jwzt_export_status','按原执行编号查询本会话本机导出回执。',{id:{type:'string',pattern:'^[a-f0-9]{64}$'}},['id'],({id},e)=>control.status(id,e))
  add('jwzt_import_attachment','读取当前会话所选的 GeoJSON 或 Shapefile ZIP 附件，一次批准后导入到本机工程。',{filename:{type:'string',maxLength:255}},[],({filename},e)=>control.importAttachment(filename,e))
}
