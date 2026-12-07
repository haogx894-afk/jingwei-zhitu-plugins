import { Icon } from './Icon'
import { AssistantMarkdown } from './AssistantMarkdown'
import { toolErrorHint } from './toolRecovery'

export type Entry = { type: string; text?: string; name?: string; summary?: string; result?: string; error?: boolean }
export type ProcessEntry = { entry: Entry; index: number }
const operations: Record<string, string> = {
  'search_commands': '查找 GIS 命令', 'search_tools': '查找可用工具', 'describe_tool': '核对工具参数', 'list_layers': '读取图层与字段', 'read_features': '读取要素数据', 'layer.symbology': '设置分级与配色', 'layout.publication': '生成图稿布局', 'edit.calculateGeometry': '计算几何指标',
  'project.info': '读取工程信息', 'layer.list': '读取图层列表', 'map.info': '读取地图状态',
  'layer.info': '读取图层信息', 'layer.fields': '读取图层字段', 'layout.inspect': '读取布局对象与参数',
  'layout.edit': '精确调整布局', 'layout.update': '更新布局对象', 'layout.activate': '切换当前布局',
  'edit.undo': '撤销修改', 'edit.redo': '重做修改', 'export_figure': '导出图稿',
  'host_export': '保存导出文件', 'retouch_image': '调整图片副本',
}
function operation(entry: Entry) {
  const id = entry.name === 'run_command' ? entry.summary?.split(/\s/, 1)[0] || 'run_command' : entry.name || 'tool'
  return operations[id] || `调用 ${id}`
}

/** One disclosure per user turn; only observable tool records and public status text. */
export function ExecutionProcess({ entries, recovered = new Set<number>(), running, paused, compacting, pending, preview, onCopy }: {
  entries: ProcessEntry[]; recovered?: Set<number>; running: boolean; paused: boolean; compacting: boolean; pending: boolean;
  preview?: string | null; onCopy: (text: string) => void;
}) {
  const tools = entries.filter(({ entry }) => entry.type === 'tool')
  const failures = tools.filter(({ entry, index }) => entry.error && !recovered.has(index)).length
  const retries = tools.filter(({ entry, index }) => entry.error && recovered.has(index)).length
  const status = compacting ? '正在整理对话记忆' : pending ? '等待确认' : running ? (tools.length ? '正在调用工具并核验' : '正在思考') : paused ? '已暂停' : '执行记录'
  return <details className="execution-process" data-state={running ? 'running' : paused || pending ? 'paused' : failures ? 'failed' : 'complete'}>
    <summary>
      <span className="process-status" aria-hidden="true">{running || compacting ? <span className="square-progress">{Array.from({length:8},(_,i)=><i key={i} style={{animationDelay:`${i*.12}s`}}/>)}</span> : <Icon name={paused || pending ? 'pause' : failures ? 'alert' : tools.length ? 'check' : 'file'}/>}</span>
      <span className="process-label">{status}</span>
      <span className="process-count">{tools.length} 项</span>
      <span className="process-chevron" aria-hidden="true"><Icon name="chevron"/></span>
    </summary>
    <div className="process-content"><ol className="execution-steps process-timeline">
      {entries.map(({ entry, index }) => <li className={`execution-step${entry.error && !recovered.has(index) ? ' failed' : ''}`} key={index}>
        <span className="step-point" aria-hidden="true"><Icon name={entry.type === 'assistant' ? 'file' : entry.error && !recovered.has(index) ? 'alert' : 'check'}/></span>
        {entry.type === 'assistant' ? <div className="process-update"><AssistantMarkdown text={entry.text || ''}/></div> : <details className="tool-record">
          <summary><b>{operation(entry)}</b><small className="step-status">{recovered.has(index) ? '首次失败，后续重试成功 · 查看详情' : entry.error ? '执行失败 · 查看原因' : '已完成 · 查看详情'}</small></summary>
          <div className="tool-record-body"><code>{entry.summary || entry.name}</code>{entry.error && toolErrorHint(entry) && <p>{toolErrorHint(entry)}</p>}<pre>{entry.result?.slice(0,8000)}</pre>
            {(entry.result?.length || 0) > 8000 && <p>显示已截短，可复制完整结果。</p>}
            <button onClick={() => onCopy(entry.result || '')}>复制完整结果</button></div>
        </details>}
      </li>)}
      {running && <li className="process-current" role="status">{pending ? '等待你确认后继续。' : compacting ? '正在生成摘要，原对话保留。' : '正在处理，已完成的结果会保留。'}</li>}
    </ol>{preview && <div className="process-update"><AssistantMarkdown text={preview}/></div>}
    {(failures > 0 || retries > 0) && <p className="process-boundary">{failures > 0 ? `${failures} 项执行失败` : ''}{failures > 0 && retries > 0 ? '；' : ''}{retries > 0 ? `${retries} 次失败已重试成功` : ''}</p>}</div>
  </details>
}
