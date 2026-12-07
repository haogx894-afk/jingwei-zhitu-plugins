import { Navigate, useLocation, useParams } from 'react-router-dom'

/** Old bookmarks arrive here before the engine mounts; retain project, query and fragment. */
export default function LegacyWorkspaceRedirect() {
  const { sessionId } = useParams()
  const { search, hash } = useLocation()
  const pathname = sessionId ? `/workspace/${encodeURIComponent(sessionId)}` : '/workspace'
  return <Navigate replace to={{ pathname, search, hash }} />
}
