import { Link, useParams } from 'react-router-dom'
import LegacyArchive from '@/components/native-site/LegacyArchive'
import '@/components/native-site/native-site.css'

export default function ArchivePage({ retired = false }: { retired?: boolean }) {
  const { sessionId, runId } = useParams()
  return <main className="native-auth h-screen overflow-auto p-6" style={{ color: 'var(--color-ink)' }}>
    <Link to="/">‹ 返回经纬知图工作台</Link>
    <section className="native-dialog wide relative mt-6" aria-label="旧版对话归档"><div className="dialog-heading"><h2>旧版对话归档</h2></div><div className="dialog-body">
      {retired && <p className="site-warning">此旧版创作入口已停用。已有对话和成果可在这里查看；GIS 分析与制图请返回工作台。</p>}
      <LegacyArchive key={sessionId || runId || 'list'} sessionId={sessionId} runId={runId} />
    </div></section>
  </main>
}
