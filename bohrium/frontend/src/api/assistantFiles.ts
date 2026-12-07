import { SERVICE_PREFIX } from '@/api/deployment'
/** JwztGIS assistant attachment contract v1.
 * Shared by the production assistant and backend. Never pass provider keys or provider file IDs from a browser.
 */
export type FilePurpose = 'auto' | 'text' | 'rich_layout' | 'gis'
export type FileStage = 'queued' | 'uploading' | 'parsing' | 'ready' | 'failed' | 'cancel_requested' | 'cancelled'
export type AssistantFileErrorCode = 'unsupported_type' | 'file_too_large' | 'empty_file' | 'password_protected' | 'parse_failed' | 'provider_busy' | 'provider_timeout' | 'model_incompatible' | 'credential_changed' | 'context_limit' | 'cancel_pending' | 'not_implemented' | 'provider_unknown' | 'file_not_ready' | 'project_changed' | 'conversation_mismatch'
export interface AssistantFileIssue { code: AssistantFileErrorCode; message: string; retryable: boolean }
export interface AssistantFile {
  id: string
  workspace_id: string
  conversation_id: string
  client_file_id: string
  filename: string
  bytes: number
  media_type: string
  kind: 'document' | 'table' | 'image' | 'gis' | 'text'
  purpose: FilePurpose
  stage: FileStage
  revision: number
  committed: boolean
  asset_id: string | null
  summary: { text: string; pages?: number; sheets?: string[]; fields?: string[]; feature_count?: number; crs?: string; truncated: boolean } | null
  error: AssistantFileIssue | null
  warnings: string[]
  updated_at: string
}
export interface AttachmentCapabilities {
  contract_version: 1
  enabled: boolean
  model: string
  supported_extensions: string[]
  purposes: FilePurpose[]
  max_files_per_message: number
  max_file_bytes: number
  max_batch_bytes: number
  max_parallel_uploads: number
  provider_documents_enabled: boolean
  reason?: string | null
}
export interface AttachmentUpload {
  conversation_id: string
  client_file_id: string
  purpose: FilePurpose
  file: File
}
export interface AttachmentMessage {
  conversation_id: string
  client_message_id: string
  text: string
  attachment_ids: string[]
  expected_project_revision: number
}
export interface AttachmentTurn { turn_id: string; conversation_id: string; state: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'; attachment_ids: string[]; execution: 'native_browser'; waiting_for: 'browser_agent' | null; text: string; expected_project_revision: number; reply: string | null; error: string | null }
export class AssistantFilesApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryable: boolean
  constructor(status: number, code: string, message: string, retryable = false) {
    super(message); this.name = 'AssistantFilesApiError'; this.status = status; this.code = code; this.retryable = retryable
  }
}
export function createAssistantFilesApi(workspaceId: string, fetcher: typeof fetch = fetch) {
  if (!workspaceId.trim()) throw new Error('需要工程 ID')
  const base = `${SERVICE_PREFIX}/api/gis/workspaces/${encodeURIComponent(workspaceId)}/assistant`
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetcher(base + path, { ...init, credentials: 'same-origin', cache: 'no-store' })
    const json = response.headers.get('content-type')?.includes('application/json')
    const body = json ? await response.json().catch(() => null) : null
    if (response.status === 401) window.dispatchEvent(new Event('native-auth-expired'))
    if (!response.ok) {
      const detail = body?.error ?? body?.detail
      const missing = [404, 405, 410, 501].includes(response.status) && path === '/files/capabilities'
      throw new AssistantFilesApiError(response.status, missing ? 'not_implemented' : detail?.code || 'request_failed',
        missing ? '聊天附件接口尚未接通' : typeof detail === 'string' ? detail : detail?.message || `附件请求失败（${response.status}）`, Boolean(detail?.retryable))
    }
    if (response.status === 204) return undefined as T
    if (!json || body === null) throw new AssistantFilesApiError(response.status, 'invalid_response', '附件接口返回了非 JSON 内容，请检查 API 路由')
    return body as T
  }
  const idPath = (id: string) => '/files/' + encodeURIComponent(id)
  return {
    createConversation: (clientId: string, title = '新对话', signal?: AbortSignal) => request<{ id: string; client_id: string; title: string }>('/conversations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, title }), signal,
    }),
    conversations: (signal?: AbortSignal) => request<{ items: { id: string; client_id: string; title: string }[] }>('/conversations', { signal }),
    message: (turnId: string, signal?: AbortSignal) => request<AttachmentTurn & { attachments: AssistantFile[] }>('/messages/' + encodeURIComponent(turnId), { signal }),
    messages: (conversationId: string, signal?: AbortSignal) => request<{ items: AttachmentTurn[] }>('/messages?conversation_id=' + encodeURIComponent(conversationId), { signal }),
    capabilities: (signal?: AbortSignal) => request<AttachmentCapabilities>('/files/capabilities', { signal }),
    list: (conversationId: string, signal?: AbortSignal) => request<{ items: AssistantFile[] }>(`/files?conversation_id=${encodeURIComponent(conversationId)}`, { signal }),
    upload: (input: AttachmentUpload, signal?: AbortSignal) => {
      const form = new FormData()
      form.append('conversation_id', input.conversation_id)
      form.append('client_file_id', input.client_file_id)
      form.append('purpose', input.purpose)
      form.append('file', input.file)
      return request<AssistantFile>('/files', { method: 'POST', body: form, signal, headers: { 'Idempotency-Key': input.client_file_id } })
    },
    inspect: (id: string, signal?: AbortSignal) => request<AssistantFile>(idPath(id), { signal }),
    retry: (id: string, signal?: AbortSignal) => request<AssistantFile>(idPath(id) + '/retry', { method: 'POST', signal }),
    cancel: (id: string, signal?: AbortSignal) => request<AssistantFile>(idPath(id) + '/cancel', { method: 'POST', signal }),
    detach: (id: string, signal?: AbortSignal) => request<void>(idPath(id), { method: 'DELETE', signal }),
    send: (message: AttachmentMessage, signal?: AbortSignal) => request<AttachmentTurn>('/messages', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': message.client_message_id }, body: JSON.stringify(message),
    }),
  }
}
