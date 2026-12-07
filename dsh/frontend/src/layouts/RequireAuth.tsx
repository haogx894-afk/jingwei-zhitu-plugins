import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { HARNESS_MODE } from '@/api/deployment'

import { useCurrentUser } from '@/hooks/useAuth'

export default function RequireAuth() {
  const { user, isLoading } = useCurrentUser()
  const { search } = useLocation()
  const chat = HARNESS_MODE && new URLSearchParams(search).get('dsh_session')

  if (isLoading) {
    return <div className="text-muted flex h-screen items-center justify-center text-sm">加载中…</div>
  }
  return user ? <Outlet /> : <Navigate to={chat ? '/auth?dsh_session=' + encodeURIComponent(chat) : '/auth'} replace />
}
