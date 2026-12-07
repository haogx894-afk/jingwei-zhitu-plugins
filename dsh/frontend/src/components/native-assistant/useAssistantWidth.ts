import { useEffect, useRef, useState, type RefObject, type PointerEvent, type KeyboardEvent } from 'react'

const KEY = 'jingwei-assistant-width-v1'
const MIN = 360
function savedWidths(): { normal: number; focus?: number } {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}')
    const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= MIN && v <= 2400
    return { normal: valid(value.normal) ? value.normal : 440, focus: valid(value.focus) ? value.focus : undefined }
  } catch { return { normal: 440 } }
}
export function useAssistantWidth(root: RefObject<HTMLDivElement | null>, focus: boolean) {
  const [preferred, setPreferred] = useState(savedWidths)
  const [room, setRoom] = useState(window.innerWidth)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const narrow = room <= 850
  const maximum = Math.max(MIN, Math.min(1200, room - (focus ? 320 : 480)))
  const width = narrow ? room : Math.min(maximum, Math.max(MIN, focus ? preferred.focus ?? room * .68 : preferred.normal))
  useEffect(() => {
    const el = root.current
    if (!el) return
    const observe = new ResizeObserver(() => setRoom(el.clientWidth))
    observe.observe(el)
    return () => observe.disconnect()
  }, [root])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(preferred)) } catch { /* Width persistence is optional. */ } }, [preferred])
  function resize(next: number) {
    const clamped = Math.round(Math.min(maximum, Math.max(MIN, next)))
    setPreferred(old => ({ ...old, [focus ? 'focus' : 'normal']: clamped }))
  }
  function finish() { drag.current = null; setDragging(false) }
  function pointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || narrow) return
    e.preventDefault(); e.stopPropagation(); e.currentTarget.focus()
    drag.current = { x: e.clientX, width }; setDragging(true); e.currentTarget.setPointerCapture(e.pointerId)
  }
  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    if (drag.current) resize(drag.current.width + drag.current.x - e.clientX)
  }
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    const next = e.key === 'ArrowLeft' ? width + (e.shiftKey ? 64 : 16) : e.key === 'ArrowRight' ? width - (e.shiftKey ? 64 : 16) : e.key === 'Home' ? MIN : e.key === 'End' ? maximum : null
    if (next !== null) { e.preventDefault(); resize(next) }
  }
  return { width, dragging, narrow, minimum: MIN, maximum, separator: {
    onPointerDown: pointerDown, onPointerMove: pointerMove,
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => { finish(); if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId) },
    onPointerCancel: finish, onLostPointerCapture: finish, onKeyDown: keyDown,
    onDoubleClick: () => setPreferred(old => focus ? { ...old, focus: undefined } : { ...old, normal: 440 }),
  } }
}
