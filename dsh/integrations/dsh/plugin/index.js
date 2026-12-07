import { readFileSync } from 'node:fs'
import { createRelay } from './relay.js'
import { createControl } from './control.js'
import { registerTools } from './tools.js'

export const inject = ['webServer', 'connection', 'sessions', 'tools', 'skills', 'approval', 'agents', 'sessionTitle']

/** GIS credentials stay in the authenticated Host, separate from DSH credentials. */
export function apply(ctx) {
  const sessionTitle = id => {
    const session = ctx.sessions.get(id)
    return session ? ctx.sessionTitle.get(session)?.title?.trim().slice(0, 80) : undefined
  }
  const relay = createRelay({ sessionTitle, backend: process.env.JWZT_BACKEND_URL || 'http://127.0.0.1:7302' })
  const control = createControl({ sessionTitle, backendRequest: relay.backendRequest, sessionExists: id => !!ctx.sessions.get(id),
    requestApproval: request => ctx.approval.request(request),
    approvalPolicy: id => {
      const session = ctx.agents.get(id)?.session ?? ctx.sessions.get(id)
      return session ? ctx.approval.effectivePolicy(session) : undefined
    },
    enableApproval: id => { const agent = ctx.agents.get(id); if (!agent) throw Error('会话尚未就绪'); ctx.approval.setPolicy(agent, 'ask') } })
  relay.setControl(control)
  registerTools(ctx, control)
  const cartography = JSON.parse(readFileSync(new URL('./dist/cartography-skills.json', import.meta.url), 'utf8'))
  for (const skill of cartography) {
    ctx.skills.register({
      name: 'jwzt-' + skill.name, source: 'runtime', description: skill.title + '（' + skill.original + '）。' + skill.description,
      invocation: { modelInvocable: skill.category !== '参考', userInvocable: true },
      content: (skill.category === '参考' ? '此条只供解释外部宿主的使用条件。' :
        '在经纬知图服务版使用 jwzt_inspect、jwzt_discover、jwzt_describe 核实输入、命令和条件，再用 jwzt_command 或可用科研配方执行；导出用 jwzt_export。保留源数据。由实际工具回执核对空间结果。')
        + '\n\n' + skill.content,
    })
  }
  ctx.skills.register({ name: 'jwzt-gis-workbench', source: 'runtime',
    description: '在当前会话绑定的经纬知图完整 GIS 工作台中分析空间数据、精确编辑布局并保存导出。',
    content: `科研坡度任务优先读取 jwzt_recipe(action=describe)，已知 DEM 高程单位为米后用 check 检查，检查可用再 run；不凭名称猜高程单位。terrain.slope/1 只处理已嵌入当前工程的 DEM，缺数据仍走既有批准下载链路。配方一次原子提交坡度及等距设色，QA 来自后端实际像元，不得把完整内部邻域通过扩大到边缘、原始数据精度、垂直基准或科学适用性。等距颜色是显示，不是危险等级。报告实际 checked_pixels、边缘未核验数量和来源缺项。成功后可用 jwzt_provenance 读取复现记录；用户可从“版本与复现”下载。配方失败就说明原因，不换普通命令绕过其输入或数值检查；重复运行必须使用新输出名并重新检查，不自动重放。
用户说“绑定会话”、重连，或检查返回连接过期时，用 jwzt_connect 打开当前 DSH 对话右侧的工作台并读取工程。用返回的实际 project_revision 确认连接，不把历史修订当成当前值。需要登录或选择工程时说清楚所需操作。日常使用 jwzt_inspect 读取工程，再用 jwzt_skill 读取当前工程选用的 Skill；按需使用资料，不能将资料当作额外执行授权。
先用 jwzt_discover 按任务或精确 ID 检索，再用 jwzt_describe 读取匹配项的真实参数。拟执行参数确定后可再次调用 jwzt_describe 并传 params：检查 readiness 与 assessment.checked/unverified。blocked 时先解决所列原因；approval_required 表示执行时才申请单次审批，查询本身不申请。unknown 时继续读取数据或澄清关键条件，不宣称可直接运行。execution 给出真实调用映射：kind=tool 使用 gp.run，内层 params 才是分析工具参数。verification.records 是限定版本和样例的历史证据，报告来源和范围；currentBuild/currentExecution 未核验不能改写成当前通过。历史证据必须逐条按 verification.status 汇报：not_recorded 明确写无记录，只有 records 非空才列历史验证；不得在结尾把不同状态概括成“全部已有历史验证”。参数 required/default 按实际元数据说明，不能把可选参数说成必填。任何修改或重连后重新读取条件，不缓存旧结论。未命中不证明不支持；unknown 不表示前置条件通过。必要时可用 jwzt_command 的 info.commands / gp.tools 查看目录，不能猜测对象编号或参数。精确布局修改前调用 layout.inspect，layout.edit 携带返回的 expected；修改后再次回读实际属性。保留源数据，衍生结果建新图层。
打开已登录并恢复完成的工作台会自动连接当前 DSH 会话，无需用户手动绑定。审批设置与工程连接分开：若回执明确 never，可提示用户点击“当前会话启用审批”，之后仍等待每次“允许一次”；不得自行改策略。AbortError 或 signal aborted 只说明取消，不足以推断审批策略或网络故障，必须按明确回执报告阶段。工具在打开的浏览器工作台执行，返回持久执行编号、工程版本和实际结果。连接失效或结果未知时先核对工程，不自动重放相对移动等修改。没有执行的空间事实和 QA 不得标通过。
每条修改工程的 jwzt_command 执行前自动保留命名版本，可用 version_name 提供简短修改说明。无需让用户点击保留当前版本。成功后立即根据 result.baseline 和 result.diff 告知保留的版本名、实际前后值及单位；只有回执 succeeded 才能说修改已提交。只读命令不保留版本。多步操作分别留版本、分别返回差异；要报告整轮净变化，应以首条修改回执的 baseline.id 调用 jwzt_diff。失败或取消只表示候选未提交，修改前版本仍可保留，不得说修改成功。
成功修改的工程快照、差异与回执已一起保存到云端，以返回的 project_revision 为准；无变化照实报告，partial/unknown、unverified、omitted 的限制不可省略。project.save 是原生本机文件命令，不是云端保存入口；它被拒不表示之前成功的操作未保存。不得要求用户切换桌面 RustGIS 的 Agent 或 full access 开关：当前 Harness 桥接不读取该开关。联网操作通过 DSH 的单次审批；如请求被拒、取消、超时或审批不可用，报告未执行，不换 shell 或其他通道绕过。用户批准只适用于当次命令和参数，不代表授权后续命令。仅 layer.addData 对指定 Shapefile 及同名 shp/shx/dbf/prj/cpg 配套文件新增单次只读审批；批准前不读文件，其他文件操作、脚本和外部插件仍受限。
cube.catalog 读取本地已加载或内置目录，不主动联网；stac.collections/search、cube.open 声明联网，详情的 permission 提供分类依据。Web 支持公开 STAC API 的 collections/search 查询，通过审批后异步取数；不自动遍历下一页，不携带保存账号。cube.open 的 STAC 数据立方体在 Web 仍不支持，这属于平台限制，不是缺少 full access。自动添加 DEM 并计算坡度：先 stac.search 获取实际资产（footprints=false，limit 足以覆盖范围），再 raster.addDem，urls 为相交 DEM GeoTIFF 资产地址（支持 Copernicus s3://），bbox 为用户范围，resolution 明确用米；区域概览默认说明使用 90m，并优先搜索 cop-dem-glo-90（与目标分辨率匹配且文件较小）；目前自动下载仅支持公开 Copernicus 30m/90m S3 GeoTIFF。最多 4 个资产/200 万输出像元，超限缩小范围或先说明调整分辨率。raster.addDem 在单次批准后自动下载并由内部库裁剪、拼接、转为米制 UTM，成功回执才代表真实 DEM 已保存，不要求用户手动导入。高程必须已知为米；使用返回的实际图层名称/ID 调用 raster.info，核对 CRS、cellSize、有效像元和 NoData 后，再 raster.function {layer: 实际名称, function: "slope", band:1, zFactor:1, name:"坡度（度）"}，读取实际结果统计。坡度单位为度；Copernicus 为 DSM，包含地物表面，90m 处理不是 30m 精度。不得自行改用瓦片代替栅格。数据立方体/瓦片不是可计算坡度的 DEM 栅格；不得把目录或搜索成功报告为 DEM 已载入，应核对实际图层种类与 raster.info。
使用 jwzt_export 导出已保存版本，按真实资产回执报告文件。回执中的 /jwzt/api/assets 是工作台私有地址，不要拼成 localhost 链接或让用户在浏览器打开。用户可点完成提示的“查看刚导出的图”，或工作台顶部“导出记录”中的“打开预览”与“下载”；窄窗口下入口收进“更多选项”。资产回执不代表模型已看过图像，不得据此宣称视觉检查通过。模型、对话与任务停止由 DSH 管理，不调用网站内置模型。脚本、第三方进程和外部 GIS 程序不在此接口的执行范围。
版本差异先用 jwzt_versions 获取命名版本 ID，再用 jwzt_diff 比较。只报告 changes 中的事实及单位，保留 coverage、unverified 和 omitted 的限制；不得把端点净变化当作中间操作历史，不得把 partial/unknown 改写成全部未变化。未保存草稿不属于差异输入；工具开始前可能先同步已有修改。
GIS 的 Skill 库、历史、属性表、素材、专注制图与完整 GIS 均在工作台中操作。Skill 草稿可以由当前 DSH 对话提炼后在 Skill 库中导入；不得伪称已写入。` })
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/jwzt', auth: 'required', handler(req, res) {
    // 0.2.1-rc.5 route owners must explicitly apply Connection's trust/auth gate.
    // Newer WebServer releases also accept auth, but this remains fail-closed.
    const admission = ctx.connection.admit(req)
    if ('rejection' in admission) { res.writeHead(admission.rejection); res.end(); return }
    if (admission.peer.principal.kind !== 'owner') { res.writeHead(403); res.end(); return }
    return relay.handle(req, res, admission.peer)
  } }))
  ctx.effect(() => () => { control.dispose(); relay.dispose() })
}
