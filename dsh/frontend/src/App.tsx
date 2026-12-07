import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'

import RequireAuth from '@/layouts/RequireAuth'
import RequireAdmin from '@/layouts/RequireAdmin'
import AuthPage from '@/pages/AuthPage'
import AdminPage from '@/pages/AdminPage'
import ArchivePage from '@/pages/ArchivePage'
import NativeGISPage from '@/pages/NativeGISPage'
import LegacyWorkspaceRedirect from '@/components/native-site/LegacyWorkspaceRedirect'
import { SITE_BASENAME } from '@/api/deployment'

export default function App() {
  return (
    <BrowserRouter basename={SITE_BASENAME}>
      <Routes>
        <Route path="/auth" element={<AuthPage />} />

        <Route element={<RequireAuth />}>
          <Route path="/" element={<NativeGISPage />} />
          <Route path="/workspace" element={<NativeGISPage />} />
          <Route path="/workspace/:sessionId" element={<NativeGISPage />} />
          <Route path="/rustgis" element={<LegacyWorkspaceRedirect />} />
          <Route path="/rustgis/:sessionId" element={<LegacyWorkspaceRedirect />} />
          <Route element={<RequireAdmin />}>
            <Route path="/admin" element={<div className="native-auth h-screen overflow-auto"><header className="border-line border-b px-6 py-3"><Link to="/">‹ 返回经纬知图工作台</Link><span className="ml-6">用户与权限管理</span></header><AdminPage /></div>} />
          </Route>
          <Route path="/archive" element={<ArchivePage />} />
          <Route path="/archive/:sessionId" element={<ArchivePage />} />
          <Route path="/archive/runs/:runId" element={<ArchivePage />} />
          {['/create', '/editor', '/editor/:sessionId', '/marketing', '/marketing/:sessionId', '/batch', '/batch/:runId', '/candidates/:runId'].map(path => <Route key={path} path={path} element={<ArchivePage retired />} />)}
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
