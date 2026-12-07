import { SERVICE_PREFIX } from '@/api/deployment'
import { useEffect, useState } from 'react'
import { api, apiError } from '@/api/client'
import { errorMessage } from '@/hooks/useAuth'
import SiteDialog from './SiteDialog'

type Config = { mode: string; encryption_ready: boolean; platform: { model: string; configured: boolean }; personal: { id: string; name: string; provider: string; base_url: string; model: string; key_configured: boolean } | null }
const endpoint = '/gis/model-connection'
export default function ModelConnection({ busy, onClose, onSaved }: { busy: boolean; onClose: () => void; onSaved: (model: string) => Promise<void> }) {
  const [config, setConfig] = useState<Config | null>(null)
  const [mode, setMode] = useState('platform'), [provider, setProvider] = useState('deepseek')
  const [address, setAddress] = useState('https://api.deepseek.com'), [key, setKey] = useState(''), [model, setModel] = useState('')
  const [models, setModels] = useState<{ id: string; name: string }[]>([])
  const [working, setWorking] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const accept = (c: Config) => { setConfig(c); setMode(c.mode === 'platform' ? 'platform' : 'personal'); setKey(''); if (c.personal) { setProvider(c.personal.provider); setAddress(c.personal.base_url); setModel(c.personal.model) } }
  useEffect(() => { let live = true; api.get<Config>(endpoint).then(c => { if (live) accept(c) }).catch(e => { if (live) setError(errorMessage(e)) }); return () => { live = false } }, [])
  const body = () => ({ mode, provider, base_url: address.trim(), model: model.trim(), expected_id: config?.personal?.id ?? null, ...(key ? { api_key: key } : {}) })
  async function run(task: () => Promise<void>) { setWorking(true); setError(''); setNotice(''); try { await task() } catch (e) { setError(errorMessage(e)) } finally { setWorking(false) } }
  const dirty = () => { setNotice(''); setModels([]) }
  return <SiteDialog title="AI 连接与模型" onClose={onClose}>
    <p className="site-help">助手设置与账号菜单使用同一份配置。切换只影响后续任务；不会自动改用另一家服务。</p>
    {busy && <p className="site-warning">任务正在执行。可以查看配置，停止或完成任务后再修改。</p>}
    {error && <p className="site-warning" role="alert">{error}</p>}
    {!config ? <p>正在读取连接…</p> : <>
      <fieldset disabled={working || busy}><div className="site-segment"><button className={mode === 'platform' ? 'selected' : ''} onClick={() => setMode('platform')}>平台服务</button><button className={mode === 'personal' ? 'selected' : ''} onClick={() => setMode('personal')}>自己的 API</button></div>
      {mode === 'platform' ? <div className="site-summary"><strong>平台服务</strong><p>当前模型：{config.platform.model || '未配置'}</p><p className="site-help">{config.platform.configured ? '由平台统一配置，按账号额度使用。平台密钥不会显示在浏览器中。' : '平台暂未配置可用连接，请联系管理员或使用自己的 API。'}</p></div> : <div className="site-form">
        <label>提供商<select value={provider} onChange={e => { setProvider(e.target.value); setKey(''); dirty() }}><option value="deepseek">DeepSeek</option><option value="compatible">OpenAI 兼容服务</option></select></label>
        <label>API 地址<input type="url" value={address} onChange={e => { setAddress(e.target.value); setKey(''); dirty() }} autoComplete="off" spellCheck={false}/></label>
        <label>API Key<input type="password" value={key} onChange={e => { setKey(e.target.value); setNotice('') }} autoComplete="new-password" placeholder={config.personal?.key_configured && address === config.personal.base_url && provider === config.personal.provider ? '已加密保存；留空沿用' : '输入你的 API Key'}/></label>
        <p className="site-help">Key 加密保存在服务端，不进入工程、聊天或下载文件。改变服务地址需要重新输入。</p>
        {!config.encryption_ready && <p className="site-warning">服务端尚未配置凭证加密，当前不能保存个人连接。</p>}
        <div className="site-row"><label className="grow">模型 ID<input list="native-provider-models" value={model} onChange={e => { setModel(e.target.value); setNotice('') }} placeholder="获取列表后选择，或手填模型 ID" autoComplete="off"/><datalist id="native-provider-models">{models.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}</datalist></label><button className="outline" onClick={() => void run(async () => { const result = await api.post<{ models: typeof models; message: string }>(endpoint + '/models', body()); setModels(result.models); setNotice(result.message) })}>获取模型</button></div>
        <button className="outline" disabled={!model.trim()} onClick={() => void run(async () => { const r = await api.post<{ message: string }>(endpoint + '/test', body()); setNotice(r.message) })}>测试连接与工具调用</button><p className="site-help">测试会向当前模型发送一次小请求，可能产生费用；不会执行 GIS 操作。</p>
      </div>}
      <div className="site-actions"><button className="primary" disabled={mode === 'personal' && (!config.encryption_ready || !model.trim())} onClick={() => void run(async () => { const response = await fetch(SERVICE_PREFIX + '/api' + endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body()) }); if (!response.ok) throw await apiError(response, '保存失败'); const next: Config = await response.json(); accept(next); await onSaved(next.mode === 'personal' ? next.personal!.model : next.platform.model); setNotice('已保存，从下一轮任务生效。') })}>{working ? '处理中…' : '保存连接'}</button>
      {config.personal && <button className="danger-text" onClick={() => { if (!confirmDelete) { setConfirmDelete(true); return } void run(async () => { accept(await api.delete<Config>(endpoint)); setModel(''); setNotice('个人凭证已删除。请主动选择平台服务或重新配置，后续任务不会自动切换。'); setConfirmDelete(false) }) }}>{confirmDelete ? '确认删除所有已存 Key' : '删除个人连接'}</button>}</div></fieldset>
      {notice && <p className="site-feedback" role="status">{notice}</p>}
    </>}
  </SiteDialog>
}
