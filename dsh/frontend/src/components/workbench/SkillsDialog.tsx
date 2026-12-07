import { SERVICE_PREFIX } from '@/api/deployment'
import { useEffect, useRef, useState } from "react";
import { api, apiError } from "@/api/client";
import { AssistantMarkdown } from "@/components/native-assistant/AssistantMarkdown";
import type { Skill, Choice } from "./types";
import { errorText } from "./types";
export default function SkillsDialog({
  selected,
  initialChoice,
  recent,
  onSelect,
  onClear,
  initialDraft,
  initialStyle,
  style,
}: {
  selected: Choice | null;
  initialChoice?: Choice | null;
  recent: string[];
  onSelect: (s: Skill, applyStyle?: boolean) => Promise<void>;
  onClear: () => Promise<void>;
  initialDraft?: string;
  initialStyle?: boolean;
  style?: Record<string, unknown>;
}) {
  const [items, setItems] = useState<Skill[]>([]),
    [tab, setTab] = useState("builtin"),
    [category, setCategory] = useState("全部"),
    [query, setQuery] = useState(""),
    [detail, setDetail] = useState<Skill | null>(null),
    [text, setText] = useState(initialDraft || ""),
    [editing, setEditing] = useState(!!initialDraft),
    [resources, setResources] = useState<Record<string, string>>(
      initialStyle && style
        ? {
            "assets/figure-style.json": btoa(
              unescape(encodeURIComponent(JSON.stringify(style))),
            ),
          }
        : {},
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [applyStyle, setApplyStyle] = useState(false);
  const [meta, setMeta] = useState<Record<string, unknown>>({}),
    [body, setBody] = useState(""),
    [raw, setRaw] = useState(!!initialDraft);
  const bodyOf = (source: string) =>
    source.replace(
      /^\uFEFF?---[^\S\r\n]*\r?\n[\s\S]*?\r?\n---[^\S\r\n]*(?:\r?\n|$)/,
      "",
    );
  function fields(metadata: Record<string, unknown>, markdown: string) {
    setMeta(metadata);
    setBody(markdown);
    setRaw(false);
  }
  function update(metadata: Record<string, unknown>, markdown = body) {
    fields(metadata, markdown);
    setText(
      "---\n" +
        Object.entries(metadata)
          .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)
          .join("\n") +
        "\n---\n\n" +
        markdown,
    );
  }
  const extra = (meta.metadata || {}) as Record<string, string>;
  useEffect(() => {
    if (!initialDraft) return;
    const data = new FormData();
    data.append("file", new Blob([initialDraft]), "SKILL.md");
    void fetch(SERVICE_PREFIX + "/api/gis/skills/inspect", { method: "POST", body: data })
      .then(async (r) => {
        if (r.ok) {
          const v = await r.json();
          fields(v.metadata, bodyOf(v.text));
        }
      })
      .catch(() => {});
  }, [initialDraft]);
  const input = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  async function inspect(form: FormData, folder = false) {
    const r = await fetch(`${SERVICE_PREFIX}/api/gis/skills/inspect${folder ? "-folder" : ""}`, {
      method: "POST", body: form,
    });
    if (!r.ok) throw await apiError(r, "导入失败");
    const v = await r.json();
    setDetail(null);
    setText(v.text);
    fields(v.metadata, bodyOf(v.text));
    setResources(v.resources);
    setEditing(true);
  }
  const load = () =>
    api.get<{ items: Skill[] }>("/gis/skills").then((r) => setItems(r.items));
  useEffect(() => {
    void load().catch((e) => setError(errorText(e)));
  }, []);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function open(s: Skill) {
    const value = await api.get<Skill>(
      `/gis/skills/${s.id}?version=${s.version}`,
    );
    setDetail(value);
    setText(value.text || "");
    fields(
      value.frontmatter || {
        name: value.name,
        description: value.description,
        metadata: {
          "jwzt-display-name": value.title,
          "jwzt-category": value.category,
        },
      },
      bodyOf(value.text || ""),
    );
    setResources(value.resources || {});
    setEditing(false);
    setApplyStyle(false);
  }
  useEffect(() => {
    if (initialChoice)
      void run(async () => {
        await open(
          await api.get<Skill>(
            `/gis/skills/${initialChoice.id}?version=${initialChoice.version}`,
          ),
        );
      });
    // Open the requested pinned version once when the details dialog mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialChoice?.id, initialChoice?.version]);
  function create() {
    setDetail(null);
    update(
      {
        name: "my-workflow-" + crypto.randomUUID().slice(0, 6),
        description: "在什么情况下使用，完成什么任务",
        metadata: {
          "jwzt-display-name": "我的 Skill",
          "jwzt-category": "分析",
        },
      },
      "## 使用条件\n\n## 执行步骤\n\n## 核验与限制\n",
    );
    setResources({});
    setEditing(true);
  }
  async function save() {
    const payload = { text, resources, expected_version: detail?.version || 0 };
    const result =
      detail && !detail.builtin
        ? await api.put<Skill>(`/gis/skills/${detail.id}`, payload)
        : await api.post<Skill>("/gis/skills", payload);
    await load();
    setDetail(result);
    setEditing(false);
    setTab("personal");
  }
  const search = query.trim().toLowerCase();
  const shown = items.filter(
    (s) =>
      (tab === "builtin"
        ? s.builtin
        : tab === "personal"
          ? !s.builtin
          : recent.includes(s.id)) &&
      (category === "全部" || category === s.category) &&
      [s.title, s.name, s.description, s.source_name || ""].some((value) => value.toLowerCase().includes(search)),
  );
  return (
    <>
      <div className="wb-actions">
        <div className="wb-tabs">
          {[
            ["builtin", "内置"],
            ["personal", "我的"],
            ["recent", "最近使用"],
          ].map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              onClick={() => {
                setTab(id);
                setDetail(null);
                setEditing(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="Skill 用途"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {["全部", "制图", "分析", "数据", "参考", "其他"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <input type="search" aria-label="查找 Skill" placeholder="搜索名称或用途"
          value={query} onChange={(e) => setQuery(e.target.value)} />
        {selected && (
          <button
            onClick={() =>
              void run(async () => {
                const value = await api.get<Skill>(
                  `/gis/skills/${selected.id}?version=${selected.version}`,
                );
                await open(value);
              })
            }
          >
            查看工程采用的 v{selected.version}
          </button>
        )}
        <button onClick={create}>＋ 新建 Skill</button>
        {selected && (
          <button onClick={() => void run(onClear)}>取消固定 Skill</button>
        )}
        <button disabled={busy} onClick={() => input.current?.click()}>导入 ZIP / SKILL.md</button>
        <button disabled={busy} onClick={() => folderInput.current?.click()}>导入文件夹</button>
        <input ref={input} hidden type="file" accept=".md,.zip" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          void run(async () => {
            const form = new FormData();
            form.append("file", file);
            await inspect(form);
          });
        }} />
        <input ref={folderInput} hidden type="file" multiple
          {...{ webkitdirectory: "" }}
          aria-label="选择完整 Skill 文件夹"
          onChange={(e) => {
            const files = Array.from(e.target.files || []).filter((f) =>
              !f.webkitRelativePath.split("/").some((p) => p.startsWith(".") || p === "__MACOSX"));
            e.target.value = "";
            if (!files.length) return;
            void run(async () => {
              if (files.length > 100 || files.reduce((n, f) => n + f.size, 0) > 5 * 1024 * 1024)
                throw Error("Skill 最多 100 个文件，总大小不超过 5 MiB");
              const form = new FormData();
              for (const file of files) form.append("files", file, file.webkitRelativePath);
              await inspect(form, true);
            });
          }} />
      </div>
      <p className="wb-muted">选择包含 SKILL.md 的文件夹，或导入 ZIP；保留 references、scripts、assets 及子目录。
        最多 100 个文件、5 MiB。资源按需读取，脚本仅保存，不自动执行。隐藏文件不导入。
      </p>
      {error && (
        <p className="wb-error" role="alert">
          {error}
        </p>
      )}
      {editing ? (
        <div className="wb-skill-edit">
          <p>
            说明什么时候用、做哪些步骤、怎样检查；保存时自动生成标准 SKILL.md。
          </p>
          <fieldset disabled={raw} className="wb-skill-fields">
            <div className="wb-two">
              <label>
                Skill 名称
                <input
                  aria-label="Skill 名称"
                  value={extra["jwzt-display-name"] || String(meta.name || "")}
                  onChange={(e) =>
                    update({
                      ...meta,
                      metadata: {
                        ...extra,
                        "jwzt-display-name": e.target.value,
                      },
                    })
                  }
                />
              </label>
              <label>
                用途分类
                <select
                  aria-label="用途分类"
                  value={extra["jwzt-category"] || "其他"}
                  onChange={(e) =>
                    update({
                      ...meta,
                      metadata: { ...extra, "jwzt-category": e.target.value },
                    })
                  }
                >
                  {["制图", "分析", "数据", "参考", "其他"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              什么时候使用
              <textarea
                aria-label="什么时候使用"
                rows={2}
                value={String(meta.description || "")}
                onChange={(e) =>
                  update({ ...meta, description: e.target.value })
                }
              />
            </label>
            <label>
              固定要求、步骤与检查
              <textarea
                aria-label="固定要求、步骤与检查"
                rows={7}
                value={body}
                onChange={(e) => update(meta, e.target.value)}
              />
            </label>
          </fieldset>
          <details open={raw || undefined}>
            <summary>标准文件设置 · 高级编辑</summary>
            <p>
              可直接编辑标准文件；手动编辑后以这里的内容为准。引用的脚本只保留，不执行。
            </p>
            <textarea
              aria-label="Skill 标准文件"
              rows={12}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setRaw(true);
              }}
            />
            {raw && (
              <button
                onClick={() =>
                  void run(async () => {
                    const form = new FormData();
                    form.append("file", new Blob([text]), "SKILL.md");
                    const r = await fetch(SERVICE_PREFIX + "/api/gis/skills/inspect", {
                      method: "POST",
                      body: form,
                    });
                    if (!r.ok) throw await apiError(r, "标准格式无效");
                    const v = await r.json();
                    fields(v.metadata, bodyOf(v.text));
                  })
                }
              >
                检查格式并返回表单
              </button>
            )}
          </details>
          <details>
            <summary>附带资源 · {Object.keys(resources).length}</summary>
            {Object.keys(resources).map((p) => (
              <p key={p}>{p}</p>
            ))}
          </details>
          <div className="wb-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void run(save)}
            >
              保存 Skill
            </button>
            {style && (
              <button
                onClick={() =>
                  setResources({
                    ...resources,
                    "assets/figure-style.json": btoa(
                      unescape(encodeURIComponent(JSON.stringify(style))),
                    ),
                  })
                }
              >
                附带当前图稿样式
              </button>
            )}
            <button onClick={() => setEditing(false)}>取消</button>
          </div>
        </div>
      ) : detail ? (
        <div>
          <div className="wb-detail-title">
            <h3>{detail.title}</h3>
            <span>
              {detail.builtin ? "内置" : "我的"} · v{detail.version}
            </span>
          </div>
          <p>{detail.description}</p>
          <div className="wb-skill-body">
            <AssistantMarkdown
              text={(detail.text || "").replace(/^---[\s\S]*?---\s*/, "")}
            />
          </div>
          {detail.category === "制图" &&
            detail.resource_paths.includes("assets/figure-style.json") && (
              <label className="wb-check">
                <input
                  type="checkbox"
                  checked={applyStyle}
                  onChange={(e) => setApplyStyle(e.target.checked)}
                />
                同时应用随附样式（版式、字号与分级；保留本图标题和数据，指标单位必须一致）
              </label>
            )}
          <div className="wb-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void run(() => onSelect(detail, applyStyle))}
            >
              用于当前对话{detail.category === "制图" ? "与图稿" : ""}
            </button>
            <button
              onClick={() => {
                if (detail.builtin) {
                  update({
                    ...meta,
                    name:
                      detail.name.slice(0, 50) +
                      "-custom-" +
                      crypto.randomUUID().slice(0, 6),
                  });
                  setDetail(null);
                }
                setEditing(true);
              }}
            >
              {detail.builtin ? "复制为我的 Skill" : "编辑新版本"}
            </button>
            {!detail.builtin && (
              <button
                onClick={() => {
                  update({
                    ...meta,
                    name:
                      detail.name.slice(0, 50) +
                      "-copy-" +
                      crypto.randomUUID().slice(0, 6),
                  });
                  setDetail(null);
                  setEditing(true);
                }}
              >
                复制为新 Skill
              </button>
            )}
            <a
              href={`${SERVICE_PREFIX}/api/gis/skills/${detail.id}/download?version=${detail.version}`}
              download
            >
              {detail.resource_paths.length ? "导出完整 Skill（ZIP）" : "导出 SKILL.md"}
            </a>
          </div>
          <p className="wb-muted">
            {detail.resource_paths.length
              ? `资源：${detail.resource_paths.join("、")}`
              : "无附带资源"}
            。修改库内 Skill 不会覆盖工程已选中的旧版本。
          </p>
        </div>
      ) : (
        <div className="wb-skill-grid">
          {shown.map((s) => (
            <button
              className="wb-skill-card"
              key={s.id}
              onClick={() => void run(() => open(s))}
            >
              <span>
                {s.category}
                {s.source_name && " · " + s.source_name}
                {selected?.id === s.id ? " · 当前选用" : ""}
              </span>
              <strong>{s.title}</strong>
              <p>{s.description}</p>
              <small>查看步骤与核验要求 ›</small>
            </button>
          ))}
          {!shown.length && <p>{search ? "没有匹配的 Skill。" : "这里还没有 Skill，可以新建或导入标准文件。"}</p>}
        </div>
      )}
    </>
  );
}
