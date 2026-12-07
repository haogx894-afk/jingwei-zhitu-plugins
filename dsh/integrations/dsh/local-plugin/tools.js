export const guide = `本地体验版：使用 jwzt_local_* 工具操作当前会话的工作台，无经纬知图账号或服务器。inspect 的 raster_style 是栅格当前实际设色，可回读分级、色带与断点；不能把矢量 renderer 当成栅格样式。先 inspect，再 discover 和 describe 获取真实参数，command 执行已有内部 GIS 命令；不猜对象或参数。运行时分析在 RustGIS/WASM 中完成。修改前自动保留本地版本，成功后汇报 result.baseline、result.diff；本地结构差异是部分覆盖，不是科学 QA。源数据不可改写，衍生结果新建图层；用户导入本地文件后分析。只在 succeeded 后报告保存成功。每个 DSH 会话独立工程，工作台需要保持打开；退出 DSH 不继续执行任务。联网仍须 DSH 允许一次；拒绝或取消不更换通道执行。不使用外部 GIS、shell 或脚本替代本工具的权限。raster.addDem 依赖服务器加工，本地体验版未提供；可用已有本地 DEM 计算。科研 recipe/provenance 的服务端独立像元核验、云端 Skill 库、跨设备同步均不提供，不得声称已通过。基础坡度等命令可执行但 scientific_qa=not_implied，先确认米制投影与高程单位。导出用 jwzt_local_export，得到本机真实文件路径和下载链接；图像文件存在不代表版式检查或科学精度通过。精确布局编辑须先 layout.inspect，并携带返回的 expected。核对活动地图要素时用 share.renderCoverage，分别报告全量、应绘、已绘及空值原因。布局地图框有独立视窗。project.save 是原生文件命令，不是本地自动保存入口，工具成功已保存。不要调用网站或服务版 jwzt_* 来补全本地任务。`
export function registerTools(ctx, control) {
  const register = (name, description, properties, required, operation) => ctx.tools.register({
    name: `jwzt_local_${name}`, description, parameters: { type: 'object', properties, required, additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute(args, exec) {
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(k => !Object.hasOwn(properties, k)) || required.some(k => !Object.hasOwn(args, k))) throw Error('无效工具参数')
      for (const [k, v] of Object.entries(args)) {
        const p = properties[k]
        if (v === null || Array.isArray(v) || typeof v !== (p.type === 'integer' ? 'number' : p.type) || p.enum && !p.enum.includes(v)
          || p.type === 'integer' && !Number.isSafeInteger(v) || p.maxLength && v.length > p.maxLength
          || typeof v === 'number' && (!Number.isFinite(v) || p.minimum !== undefined && v < p.minimum || p.maximum !== undefined && v > p.maximum)) throw Error(`无效参数 ${k}`)
      }
      if (JSON.stringify(args).length > 1000000) throw Error('参数过大，请在工作台导入文件')
      return control.execute(operation(args), exec)
    },
  })
  register('inspect', '读取本地 GIS 工程、图层与布局。需要先打开本地体验工作台，无需账号。', {}, [], () => ({ kind: 'inspect' }))
  register('discover', '查找本地引擎中的命令和分析工具；匹配后用 describe 获取参数。', { query: { type: 'string', maxLength: 256 }, limit: { type: 'integer', minimum: 1, maximum: 40 } }, ['query'], a => ({ kind: 'discover', ...a }))
  register('describe', '读取命令/工具真实参数及引擎条件；仅表示引擎能力，服务端 DEM 加工与科研配方在本地体验版不可用。', { kind: { type: 'string', enum: ['command', 'tool'] }, id: { type: 'string', maxLength: 160 }, params: { type: 'object' } }, ['kind', 'id'], a => ({ kind: 'describe', capabilityKind: a.kind, id: a.id, params: a.params }))
  register('command', '执行内部 GIS 命令，自动保存本地修改前版本并返回结构差异。联网需要 DSH 单次审批。衍生结果应新建图层；不允许外部脚本/程序。未包含 raster.addDem 服务端处理。', { command: { type: 'string', maxLength: 160 }, params: { type: 'object' }, version_name: { type: 'string', maxLength: 60 } }, ['command', 'params'], a => ({ kind: 'command', ...a }))
  register('export', '导出当前本地工程的真实图稿，返回本机文件路径。map 仅 PNG；layout 支持 PNG/PDF/SVG。回执不构成科学 QA。', { target: { type: 'string', enum: ['map', 'layout'] }, format: { type: 'string', enum: ['png', 'pdf', 'svg'] }, dpi: { type: 'number', minimum: 36, maximum: 600 } }, ['target', 'format'], a => ({ kind: 'export', ...a }))
  register('versions', '读取当前本地工程自动保留的命名版本。', {}, [], () => ({ kind: 'versions' }))
  register('diff', '比较本地命名版本与当前保存工程或另一版本。按 JSON 路径作有限结构比较，部分覆盖；不构成精确数值、外部数据或科学 QA。', { before: { type: 'string', maxLength: 36 }, after: { type: 'string', maxLength: 36 } }, ['before'], a => ({ kind: 'diff', ...a }))
}
