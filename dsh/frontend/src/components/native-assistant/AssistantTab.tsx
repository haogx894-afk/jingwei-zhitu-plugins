import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
export default function AssistantTab({ onOpen, badge, title }: { onOpen: () => void; badge: string; title: string }) {
  const [ratio, setRatio] = useState(() => { const value = Number(localStorage.getItem('gis-assistant-tab-y') || '.4'); return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : .4 })
  const [dragging,setDragging]=useState(false)
  const drag = useRef<{ id:number; start: number; offset: number; moved: boolean; original:number } | null>(null)
  const ref = useRef<HTMLElement>(null), skipClick = useRef(false)
  useEffect(() => { localStorage.setItem('gis-assistant-tab-y', String(ratio)) }, [ratio])
  function move(clientY: number) { const parent = ref.current?.parentElement?.getBoundingClientRect(); if (!parent) return; const y = Math.max(85, Math.min(parent.height - 70, clientY - parent.top)); setRatio(y / parent.height) }
  function end(button:HTMLButtonElement,cancel=false) {const d=drag.current;if(!d)return;drag.current=null;setDragging(false);skipClick.current=d.moved;if(cancel)setRatio(d.original);if(button.hasPointerCapture(d.id))button.releasePointerCapture(d.id)}
  return <aside ref={ref} className="rail" aria-label="已收起的 AI 助手" style={{ top: `clamp(85px, ${ratio * 100}%, calc(100% - 70px))` }}><button className={`rail-open${dragging?' dragging':''}`} aria-label="展开 AI 助手，恢复当前对话" aria-expanded={false} aria-controls="gis-ai" aria-description="点击展开；按住上下拖动。方向键移动，Home、End 移到边缘，Escape 取消拖动。" title={`${title}；点击展开，上下拖动可避开地图`}
    onPointerDown={e => { if (e.button !== 0 || !e.isPrimary) return; skipClick.current=false;e.currentTarget.focus({preventScroll:true});const rect = e.currentTarget.getBoundingClientRect(); drag.current = { id:e.pointerId,start: e.clientY, offset: e.clientY - (rect.top + rect.height / 2), moved: false,original:ratio }; e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => { const d = drag.current; if (!d || d.id!==e.pointerId) return; if (Math.abs(e.clientY - d.start) > 5) d.moved = true; if (d.moved) {setDragging(true);move(e.clientY - d.offset)} }}
    onPointerUp={e => end(e.currentTarget)}
    onPointerCancel={e => end(e.currentTarget,true)} onLostPointerCapture={e=>end(e.currentTarget,true)}
    onClick={e => { if (skipClick.current && e.detail!==0) { skipClick.current = false; return } skipClick.current=false;onOpen() }}
    onKeyDown={e => {if(e.key==='Escape'&&drag.current){e.preventDefault();e.stopPropagation();end(e.currentTarget,true);return}if (['ArrowUp','ArrowDown','Home','End'].includes(e.key)) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); move(e.key==='Home'?0:e.key==='End'?Infinity:r.top+r.height/2+(e.key==='ArrowUp'?-1:1)*(e.shiftKey?60:20)) } }}><span className="edge-grip" aria-hidden="true"/><Icon name="assistant"/><span className="edge-label" aria-hidden="true">AI</span>{badge && <span className="tab-badge">{badge}</span>}</button></aside>
}
