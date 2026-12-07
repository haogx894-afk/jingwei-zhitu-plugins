/** Raw public ToolDefinition contract, compatible with the pinned desktop runtime. */
export function registerTools(ctx, control) {
  const register = (name, description, properties, required, operation) => ctx.tools.register({
    name, description, parameters: { type: 'object', properties, required, additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }] },
    execute: (args, exec) => {
      if (!args || Array.isArray(args) || typeof args !== 'object' || Object.keys(args).some(key => !Object.hasOwn(properties, key)) || required.some(key => !Object.hasOwn(args, key))) throw Error('工具参数不符合声明')
      for (const [key, value] of Object.entries(args)) {
        const spec = properties[key]
        const type = spec.type === 'integer' ? 'number' : spec.type
        if (typeof value !== type || value === null || Array.isArray(value)
          || spec.type === 'integer' && !Number.isSafeInteger(value)
          || type === 'number' && (!Number.isFinite(value) || spec.minimum !== undefined && value < spec.minimum || spec.maximum !== undefined && value > spec.maximum)
          || spec.maxLength && value.length > spec.maxLength || spec.enum && !spec.enum.includes(value)) throw Error(`工具参数 ${key} 无效`)
      }
      if (name === 'jwzt_command' && args.command === 'project.save') throw Error('project.save 是原生本机文件保存，不是云端保存入口。成功的 jwzt_command 已自动保存云端，请核对其 project_revision 回执；导出图稿请用 jwzt_export。此拒绝不表示此前成功的编辑未保存。')
      if (name === 'jwzt_command' && ['raster.function', 'raster.functionChain'].includes(args.command)
        && (typeof args.params.layer !== 'string' || !args.params.layer.trim())) {
        throw Error(`${args.command} 的 params.layer 必须是已有栅格图层的名称字符串，不能是数字 ID 或对象。请先 jwzt_inspect 读取实际名称，再传 {"layer":"实际图层名称","function":"slope","zFactor":1,"name":"坡度（度）"}（functionChain 使用 steps）。此参数错误尚未进入工程执行，也未保留版本。`)
      }
      if (name === 'jwzt_skill' && args.id && !/^(?:builtin:[a-zA-Z0-9_.-]+|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(args.id)) {
        throw Error('读取当前工程选用的 Skill 请直接调用 jwzt_skill({})。读取其他 Skill 请使用目录返回的实际 id。')
      }
      if (name === 'jwzt_connect') return control.connect(exec)
      return control.execute(operation(args), exec)
    },
  })
  register('jwzt_connect', '用户要求绑定会话、连接工程或连接失效时调用。在当前 DSH 对话打开经纬知图，等待本窗口完成工程绑定，再实际只读检查。只以成功回执中的 project_revision 报告版本。', {}, [])
  register('jwzt_recipe', '使用固定科研配方 terrain.slope/1。action=describe 查看要求；check 只核对当前保存 DEM；run 在同一事务内计算坡度、等距 YlOrRd 设色、独立核对完整邻域像元后保存。params={layer:已有唯一 DEM 名称,name:新坡度层名称,elevation_unit:"m",classes:2到9(默认5),source_note:来源说明(可选)}。必须已知高程单位为米，不可猜测。需已嵌入、单波段、米制投影、最多200万像元；不下载、不覆盖同名结果。源数据、既有图层与布局保持；失败不提交。成功回执包含自动版本、差异及复现记录。像元数学一致性不是科学适用性或精度评定；等距分级不是危险等级。',
    { action: { type: 'string', enum: ['describe', 'check', 'run'] }, params: { type: 'object', additionalProperties: true } }, ['action'], args => ({ kind: 'recipe', ...args }))
  register('jwzt_provenance', '列出当前工程已完成科研配方的复现记录；传 id=execution_id 读取某次持久报告，包含输入/输出摘要、步骤、参数、像元核验范围、来源记录及未知项。只读，不执行或重放配方；原始数据来源声明与已匹配导入回执分开，不把未记录说成已核验。',
    { id: { type: 'string', maxLength: 36 } }, [], args => ({ kind: 'provenance', ...args }))
  register('jwzt_discover', '按中文、英文或精确 ID 检索当前 GIS 命令和分析工具。返回排序、命中总数和省略数；未命中不证明不支持。先发现，再用 jwzt_describe 读取参数；本工具不运行分析。',
    { query: { type: 'string', maxLength: 256 }, limit: { type: 'integer', minimum: 1, maximum: 40 } }, ['query'], args => ({ kind: 'discover', ...args }))
  register('jwzt_describe', '按发现结果的 kind 和 id 读取真实参数、当前输入/运行条件、审批要求和历史验证来源。可传 params 检查拟执行参数，不执行分析、不申请批准。execution 给出实际命令映射；unknown 需继续核实，blocked 需先解决。历史验证不表示当前数据或构建已通过；命令帮助文本不是 JSON Schema。',
    { kind: { type: 'string', enum: ['command', 'tool'] }, id: { type: 'string', maxLength: 160 }, params: { type: 'object', additionalProperties: true } }, ['kind', 'id'], args => ({ kind: 'describe', capabilityKind: args.kind, id: args.id, ...(args.params === undefined ? {} : { params: args.params }) }))
  register('jwzt_versions', '列出当前绑定工程保留的命名版本，返回可用于 jwzt_diff 的版本 ID 和云端修订号。只读，不创建或恢复版本。', {}, [], () => ({ kind: 'versions' }))
  register('jwzt_diff', '比较同一工程的两个命名版本；省略 after 时与当前已保存工程比较。before/after 必须是 jwzt_versions 返回的版本 ID，不能使用修订号。返回确定性的净变化、原始数值、覆盖范围和未知项；不是中间操作历史或科学 QA。',
    { before: { type: 'string', maxLength: 36 }, after: { type: 'string', maxLength: 36 } }, ['before'], args => ({ kind: 'diff', ...args }))
  register('jwzt_inspect', '读取当前会话绑定的 GIS 工程、图层、布局与精确属性。先检查实际对象，再编辑；回执不代表科学 QA 已通过。', {}, [], () => ({ kind: 'inspect' }))
  register('jwzt_export', '导出当前已保存工程。文件仅在当前对话右侧工作台的“导出记录”预览或下载，不拼接对外链接。返回真实文件资产和同一工程版本的持久回执；布局支持 PNG、PDF、SVG，地图仅 PNG。不能把导出成功当作科学 QA 通过。',
    { target: { type: 'string', enum: ['map', 'layout'] }, format: { type: 'string', enum: ['png', 'pdf', 'svg'] }, dpi: { type: 'number', minimum: 36, maximum: 600 } }, ['target', 'format'], args => ({ kind: 'export', ...args }))
  register('jwzt_skill', '读取当前工程选用的 Skill 或指定版本，按需读取其 references/assets/scripts。脚本仅作为资料返回，不自动执行。先不带参数读取当前选择。',
    { id: { type: 'string', maxLength: 160 }, version: { type: 'integer', minimum: 1 }, resource: { type: 'string', maxLength: 500 } }, [], args => ({ kind: 'skill', ...args }))
  register('jwzt_command', '执行内部 GIS 命令。修改前自动保留命名版本，成功回执的 result.baseline 和 result.diff 返回基线与确定性差异，请直接向用户汇报。version_name 可写简短修改说明，省略使用命令 ID。只读命令不留版本。raster.function/functionChain 的 params.layer 必须是已有栅格图层的名称字符串，不是数字 ID 或对象；先 inspect 获取名称。layout.edit 必须携带刚从 layout.inspect 读取的 expected。联网命令会请求 DSH 单次审批，批准仅限本次命令与参数；不得自行提供批准标志。不能调用外部程序、脚本或第三方插件；未知结果不得自动重放。',
    { command: { type: 'string', maxLength: 160 }, params: { type: 'object', additionalProperties: true }, version_name: { type: 'string', maxLength: 60 } }, ['command', 'params'], args => ({ kind: 'command', ...args }))
}
