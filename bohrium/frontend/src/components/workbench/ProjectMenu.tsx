import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/native-assistant/Icon";

export type ProjectActions = {
  localSession?: boolean;
  onData?: () => void;
  recent: { id: string; title: string }[];
  current: string;
  busy: boolean;
  onSwitch: (id: string) => void;
  onNew: () => void;
  onImport: () => void;
  onRename: () => void;
};

/** One project entry point. File imports create a new workspace, never replace this one. */
export default function ProjectMenu({ title, saved, actions, onAll, onSave, onBackup }: {
  title: string; saved: string; actions: ProjectActions;
  onAll: () => void; onSave: () => void; onBackup: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const close = (restore = false) => { setOpen(false); if (restore) trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    // Clicking the WASM iframe does not bubble a pointer event into this document.
    const blur = () => { if (document.activeElement?.tagName === "IFRAME") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("blur", blur);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("blur", blur); };
  }, [open]);
  const action = (fn: () => void) => { close(true); fn(); };
  return <div className="wb-project-wrap" data-workspace={actions.current} ref={root} onBlur={e => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  }} onKeyDown={e => {
    if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(true); }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (!open) { setOpen(true); return; }
    const items = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <button ref={trigger} className="wb-project" title={title} aria-label={`工程菜单：${title}`}
      aria-haspopup="menu" aria-expanded={open} aria-controls="wb-project-menu" onClick={() => setOpen(v => !v)}>
      <span className="wb-project-title">{title}</span><Icon name="chevron"/>
    </button>
    {open && <div className="wb-project-menu" id="wb-project-menu" role="menu" aria-label="工程菜单">
      <div className="wb-project-current" role="presentation"><strong>{title}</strong><small>{saved}</small></div>
      {!actions.localSession && <button role="menuitem" disabled={actions.busy} onClick={() => action(actions.onNew)}>新建工程</button>}
      {actions.onData && <button role="menuitem" disabled={actions.busy} onClick={() => action(actions.onData!)}>导入数据…</button>}
      <button role="menuitem" disabled={actions.busy} onClick={() => action(actions.onImport)}>打开本机备份…<small>{actions.localSession ? ".rgis · 替换本会话工程，保留修改前版本" : ".rgis · 新建独立工程"}</small></button>
      <button role="menuitem" disabled={actions.busy} onClick={() => action(actions.onRename)}>重命名当前工程</button>
      <button role="menuitem" onClick={() => action(onSave)}>保存状态与重试</button>
      <button role="menuitem" onClick={() => action(onBackup)}>下载工程备份</button>
      {actions.recent.length > 0 && <><div role="separator"/><div className="wb-menu-caption" role="presentation">最近工程</div>
        {actions.recent.slice(0, 5).map(p => <button role="menuitem" key={p.id} title={p.title}
          disabled={actions.busy || p.id === actions.current} onClick={() => action(() => actions.onSwitch(p.id))}>
          <span>{p.title}</span>{p.id === actions.current && <Icon name="check"/>}
        </button>)}
      </>}
      {!actions.localSession && <><div role="separator"/><button role="menuitem" onClick={() => action(onAll)}>查看全部工程…</button></>}
    </div>}
  </div>;
}
