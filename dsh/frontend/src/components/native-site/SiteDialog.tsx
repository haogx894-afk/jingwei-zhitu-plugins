import { useEffect, useRef, type ReactNode } from 'react'

export default function SiteDialog({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const previous = document.activeElement as HTMLElement; const dialog = ref.current; dialog?.showModal(); return () => { dialog?.close(); previous?.focus() } }, [])
  return <dialog className={`native-dialog${wide ? ' wide' : ''}`} ref={ref} onCancel={e => { e.preventDefault(); onClose() }} aria-label={title} onClick={e => { if (e.target === e.currentTarget) onClose() }}><div className="dialog-heading"><h2>{title}</h2><button aria-label="关闭面板" onClick={onClose}>×</button></div><div className="dialog-body">{children}</div></dialog>
}
