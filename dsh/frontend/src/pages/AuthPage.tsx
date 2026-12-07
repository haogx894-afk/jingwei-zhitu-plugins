import { HARNESS_MODE, siteAsset } from '@/api/deployment'
import { useState } from 'react'
import '@/components/native-site/native-site.css'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import { errorMessage, useAuthActions, useCurrentUser } from '@/hooks/useAuth'

type Mode = 'login' | 'register'
type Rules = { minLength?: number; maxLength?: number; pattern?: string; title?: string }

const COPY: Record<Mode, { title: string; submit: string; switchTo: Mode; switchHint: string }> = {
  login: { title: '登录', submit: '登录', switchTo: 'register', switchHint: '还没有账号？注册' },
  register: {
    title: '创建账号',
    submit: '提交注册申请',
    switchTo: 'login',
    switchHint: '已有账号？登录',
  },
}

// 与后端 Credentials 一致，注册时先在浏览器拦下，不用等一次请求。登录不限长度，老账号也进得来。
const RULES: Record<Mode, { username: Rules; password: Rules }> = {
  login: { username: {}, password: {} },
  register: {
    username: {
      minLength: 3,
      maxLength: 32,
      pattern: '[\\p{L}\\p{N}_]{3,32}',
      title: '3–32 位字母、数字或下划线',
    },
    password: { minLength: 6, maxLength: 64, title: '6–64 位' },
  },
}

export default function AuthPage() {
  const [params, setParams] = useSearchParams()
  const chat = HARNESS_MODE && params.get('dsh_session')
  const destination = chat ? '/workspace?dsh_session=' + encodeURIComponent(chat) : '/'
  const mode: Mode = params.get('mode') === 'register' ? 'register' : 'login'
  const copy = COPY[mode]

  const navigate = useNavigate()
  const { user, isLoading } = useCurrentUser()
  const { login, register } = useAuthActions()
  const action = mode === 'login' ? login : register

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState<string | null>(null)

  if (!isLoading && user) return <Navigate to={destination} replace />

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setNotice(null)
    action.mutate(
      { username, password },
      {
        onSuccess: (result) => {
          if (mode === 'register' && result.status === 'pending') {
            setNotice('注册申请已提交，请等待管理员审核通过后再登录。')
            setPassword('')
            return
          }
          navigate(destination, { replace: true })
        },
      },
    )
  }

  const switchMode = () => {
    action.reset()
    setParams(chat ? { mode: copy.switchTo, dsh_session: chat } : { mode: copy.switchTo })
  }

  return (
    <div className="native-auth relative isolate flex min-h-screen items-center justify-center px-6 py-12">


      <div className="relative w-full max-w-sm">

        <div className="border-line bg-paper rounded-panel shadow-panel border p-8">
          <div>
            <img src={siteAsset("/brand/logo.svg")} alt="经纬知图" className="h-10 w-auto" />
          </div>

          <h1 className="text-ink mt-6 text-2xl font-semibold tracking-tight">{copy.title}</h1>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field
              label="用户名"
              value={username}
              onChange={setUsername}
              autoComplete="username"
              placeholder="3–32 位字母、数字或下划线"
              rules={RULES[mode].username}
            />
            <Field
              label="密码"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder="至少 6 位"
              rules={RULES[mode].password}
            />

            {action.isError && <p className="text-danger text-sm">{errorMessage(action.error)}</p>}
            {notice && <p className="text-brand-strong text-sm leading-relaxed">{notice}</p>}

            <button
              type="submit"
              disabled={action.isPending}
              className="bg-dark hover:bg-brand-strong rounded-control w-full py-2.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
            >
              {action.isPending ? '处理中…' : copy.submit}
            </button>
          </form>

          <button
            type="button"
            onClick={switchMode}
            className="text-muted hover:text-brand-strong mt-5 text-sm transition-colors"
          >
            {copy.switchHint}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  autoComplete,
  placeholder,
  rules,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  autoComplete?: string
  placeholder?: string
  rules?: Rules
}) {
  return (
    <label className="block">
      <span className="text-muted mb-1.5 block text-sm">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required
        {...rules}
        className="border-line bg-paper text-ink placeholder:text-faint focus:border-brand rounded-control w-full border px-3.5 py-2.5 text-sm outline-none transition-colors"
      />
    </label>
  )
}
