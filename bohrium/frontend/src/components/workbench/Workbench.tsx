import { SERVICE_PREFIX, HARNESS_MODE, siteAsset } from '@/api/deployment'
import { useEffect, useRef, useState, useCallback } from "react";
import { api, apiError } from "@/api/client";
import { AssistantMarkdown } from "@/components/native-assistant/AssistantMarkdown";
import { Icon } from "@/components/native-assistant/Icon";
import SkillsDialog from "./SkillsDialog";
import VersionComparison from "./VersionComparison";
import ProjectMenu, { type ProjectActions } from "./ProjectMenu";
import {
  visualEdits,
  copyColors,
  finiteValues,
  styleDifferences,
} from "./operations";
import {
  defaults,
  papers,
  errorText,
  download,
  type Host,
  type Native,
  type Preferences,
  type Settings,
  type Skill,
} from "./types";
import "./workbench.css";
import { transitionTheme } from "./themeTransition";
const names: Record<string, string> = {
  legend: "图例",
  scaleBar: "比例尺",
  text: "文字",
  northArrow: "指北针",
  mapFrame: "地图框",
};
const color = (v: unknown) =>
  Array.isArray(v)
    ? "#" +
      v
        .slice(0, 3)
        .map((n) => Number(n).toString(16).padStart(2, "0"))
        .join("")
    : "#222222";
const EMPTY: Native = {};
const tagged = (e: Native) =>
  (Object.values(e?.properties?.kind || {})[0] as Native) || EMPTY;
const geometryKey = (text: string) => {
  const p = JSON.parse(text);
  return JSON.stringify([p.maps, p.layouts], (key, value) =>
    key === "geometry_rev" ? undefined : value,
  );
};
const settingDefault: Settings = {
  skill: null,
  figure_skill: null,
  mode: "focus",
  units: {},
  series: {},
};
export default function Workbench({
  host,
  ready,
  dark,
  title,
  saved,
  onProjects,
  projectActions,
  onSave,
  onMaterials,
  onExports,
  onAccount,
  onConnection,
  local,
}: {
  host: Host | null;
  ready: boolean;
  dark: boolean;
  title: string;
  saved: string;
  onProjects: () => void;
  projectActions: ProjectActions;
  onSave: () => void;
  onMaterials: () => void;
  onExports: () => void;
  onAccount: () => void;
  onConnection: () => void;
  local?: {versions:()=>void; skillFiles:NonNullable<Parameters<typeof SkillsDialog>[0]["localFiles"]>};
}) {
  const [native, setNative] = useState<Native | null>(null),
    [inspect, setInspect] = useState<Native | null>(null),
    [settings, setSettings] = useState<Settings>(settingDefault),
    [prefs, setPrefs] = useState<Preferences>(defaults),
    [skills, setSkills] = useState<Skill[]>([]);
  const [dialog, setDialog] = useState(""),
    [serifAvailable, setSerifAvailable] = useState(false),
    [error, setError] = useState(""),
    [working, setWorking] = useState(false),
    [notice, setNotice] = useState(""),
    [tab, setTab] = useState("layout"),
    [mobile, setMobile] = useState(false),
    [draftSkill, setDraftSkill] = useState("");
  const [layerId, setLayerId] = useState<number | null>(null),
    [form, setForm] = useState<Native>({}),
    [style, setStyle] = useState<Native>({
      field: "",
      classes: 6,
      method: "naturalBreaks",
      ramp: "Blues",
      breaks: "",
    }),
    [unit, setUnit] = useState(""),
    [step, setStep] = useState(1);
  const [newTitle, setNewTitle] = useState(""),
    [request, setRequest] = useState(""),
    [newFile, setNewFile] = useState<File | null>(null),
    [versionName, setVersionName] = useState(""),
    [versions, setVersions] = useState<Native[]>([]),
    [format, setFormat] = useState("png"),
    [filename, setFilename] = useState("图稿"),
    [exported, setExported] = useState<Native | null>(null);
  const [summaryRange, setSummaryRange] = useState("sessions");
  const [history, setHistory] = useState<Native[]>([]),
    [chosenChats, setChosenChats] = useState<number[]>([-1]),
    [summary, setSummary] = useState(""),
    [targets, setTargets] = useState<number[]>([]),
    [seriesOptions, setSeriesOptions] = useState({
      breaks: true,
      palette: true,
      extent: true,
      layout: true,
    }),
    [replacement, setReplacement] = useState(""),
    [mapped, setMapped] = useState(""),
    [sourceUnit, setSourceUnit] = useState(""),
    [conversion, setConversion] = useState(false);
  const [pinned, setPinned] = useState<{ figure?: Skill; active?: Skill }>({}),
    [styleBaseline, setStyleBaseline] = useState<Native | null>(null),
    [draftHasStyle, setDraftHasStyle] = useState(false);
  const [paperForm, setPaperForm] = useState<Native>({
    title: "",
    width: 190,
    height: 199,
    font: "Sans",
  });
  const [breakMode, setBreakMode] = useState("current"),
    [bindings, setBindings] = useState<Record<number, string>>({}),
    [fonts, setFonts] = useState<string[]>([]);
  const [compare, setCompare] = useState(false),
    before = useRef<string | null>(null),
    after = useRef<string | null>(null),
    [undo, setUndo] = useState(false),
    [comparisonImage, setComparisonImage] = useState("");
  const busy = useRef(false),
    snapshotKey = useRef(""),
    settingsRef = useRef(settings),
    dialogRef = useRef<HTMLDivElement>(null),
    oldFocus = useRef<HTMLElement | null>(null);
  const base = host ? `/gis/workspaces/${host.workspace}` : "";
  const frameMap = native?.layouts?.[native?.active_layout]?.elements?.find(
    (e: Native) => e.kind?.MapFrame,
  )?.kind.MapFrame.map;
  const map = native?.maps?.find((m: Native) =>
      frameMap ? m.name === frameMap : m.index === native.active_map,
    ),
    layers: Native[] = map?.layers || [],
    layer = layers.find((l) => l.id === layerId) || layers[0];
  const elements: Native[] = inspect?.elements || [],
    selected =
      elements.find((e) => e.element === native?.selected) ||
      elements.find((e) => e.type === "legend") ||
      elements[0],
    props = selected?.properties || EMPTY,
    kind = tagged(selected || {}),
    layoutIndex = native?.active_layout;
  const figureSkill =
      pinned.figure?.id === settings.figure_skill?.id
        ? pinned.figure
        : skills.find((s) => s.id === settings.figure_skill?.id),
    activeSkill =
      pinned.active?.id === settings.skill?.id
        ? pinned.active
        : skills.find((s) => s.id === settings.skill?.id);
  const differences = styleDifferences(
    styleBaseline,
    inspect?.page,
    elements,
    layer?.renderer,
    host && inspect?.persistentId ? { workspace: host.workspace, layout: inspect.persistentId } : undefined,
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const read = (choice: Settings["skill"]) =>
          choice
            ? api.get<Skill>(
                `/gis/skills/${choice.id}?version=${choice.version}`,
              )
            : Promise.resolve(undefined);
        const [active, figure] = await Promise.all([
          read(settings.skill),
          read(settings.figure_skill),
        ]);
        if (cancelled) return;
        setPinned({ active, figure });
        const saved = figure?.resources?.["assets/figure-style.json"];
        setStyleBaseline(
          saved
            ? JSON.parse(
                new TextDecoder().decode(
                  Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)),
                ),
              )
            : null,
        );
      } catch (e) {
        if (!cancelled) setError(errorText(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [settings.skill, settings.figure_skill]);
  const locked = working || compare;
  useEffect(() => {
    if (!host || !ready) return;
    const search = (e: KeyboardEvent) => {
      if (host.engineActivity().busy) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        void host.commandSearch().catch(e => setError(errorText(e)));
      }
    };
    window.addEventListener("keydown", search);
    return () => window.removeEventListener("keydown", search);
  }, [host, ready]);

  useEffect(() => {
    if (!host || !ready || layoutIndex == null || settings.mode !== "focus")
      return;
    // Wait for the focus-mode canvas to receive its new viewport before fitting.
    const timer = setTimeout(() => {
      void host.workbench({ view: "fit" }).catch((e) => setError(errorText(e)));
    }, 250);
    return () => clearTimeout(timer);
  }, [host, ready, layoutIndex, settings.mode]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const refresh = useCallback(async () => {
    if (!host || host.engineActivity().busy) return;
    const epoch = host.engineActivity().epoch;
    const n = await host.workbench();
    if (host.engineActivity().busy || host.engineActivity().epoch !== epoch) return;
    const key = JSON.stringify(n);
    if (key !== snapshotKey.current) {
      let inspected = null;
      if (n.active_layout != null) {
        inspected = await host.command(
            "layout.inspect",
            { layout: n.active_layout },
            true,
          );
      }
      if (host.engineActivity().busy || host.engineActivity().epoch !== epoch) return;
      snapshotKey.current = key;
      setNative(n);
      setInspect(inspected);
    }
  }, [host]);
  useEffect(() => {
    if (!host || !ready) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    void (async () => {
      try {
        const [p, s, k] = await Promise.all([
          api.get<Preferences>("/gis/preferences"),
          api.get<Partial<Settings>>(base + "/workbench"),
          api.get<{ items: Skill[] }>("/gis/skills"),
        ]);
        if (stopped) return;
        setPrefs(p);
        setSkills(k.items);
        const next = { ...settingDefault, ...s, mode: s.mode || p.mode };
        setSettings(next);
        await host.workbench({ focus: next.mode === "focus", unified_header: true });
        const a = await host.assistantSnapshot();
        if (local || !!a.dark !== (p.theme === "dark")) await host.setTheme(p.theme === "dark");
        const installed = await host.command("labels.fonts", {}, true);
        setFonts(installed.fonts || []);
        setSerifAvailable(!!installed.serif);
        await refresh();
      } catch (e) {
        setError(errorText(e));
      }
    })();
    const poll = async () => {
      const observedEpoch = host.engineActivity().epoch;
      if (!stopped && !busy.current && !host.engineActivity().busy)
        try {
          await refresh();
          if (!stopped && !host.engineActivity().busy && host.engineActivity().epoch === observedEpoch)
            setError(old => old.startsWith("读取引擎状态超时") ? "" : old);
        } catch (e) {
          // A read queued before an execution is obsolete, including its error.
          // Actual execution failures are handled by the Harness receipt path.
          if (!stopped && !host.engineActivity().busy && host.engineActivity().epoch === observedEpoch) setError(errorText(e));
        }
      if (!stopped) timer = setTimeout(poll, 850);
    };
    timer = setTimeout(poll, 1200);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [host, ready, base, refresh]);
  useEffect(() => {
    const root = document.querySelector(".native-site") as HTMLElement | null;
    if (!root) return;
    root.classList.add("wb-site");
    root.dataset.mode = settings.mode;
    root.classList.toggle("wb-mobile-editor", mobile);
    root.style.setProperty("--native-title-height", "43px");
    return () => {
      root.classList.remove("wb-site", "wb-mobile-editor");
      delete root.dataset.mode;
    };
  }, [settings.mode, mobile]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const el = document.querySelector(
        ".gis-assistant .ai:not([hidden])",
      ) as HTMLElement | null;
      document
        .querySelector<HTMLElement>(".native-site")
        ?.style.setProperty(
          "--wb-chat",
          `${el?.getBoundingClientRect().width || 0}px`,
        );
    });
    const el = document.querySelector(".gis-assistant .ai");
    if (el) observer.observe(el);
    const mutation = new MutationObserver(() => {
      const el = document.querySelector(
        ".gis-assistant .ai:not([hidden])",
      ) as HTMLElement | null;
      document
        .querySelector<HTMLElement>(".native-site")
        ?.style.setProperty(
          "--wb-chat",
          `${el?.getBoundingClientRect().width || 0}px`,
        );
    });
    const root = document.querySelector(".gis-assistant");
    if (root)
      mutation.observe(root, {
        attributes: true,
        subtree: true,
        attributeFilter: ["hidden", "style"],
      });
    return () => {
      observer.disconnect();
      mutation.disconnect();
    };
  }, [ready, host]);
  useEffect(() => {
    if (!inspect) return;
    const main = inspect.elements
      .filter((e: Native) => e.type === "text")
      .sort((a: Native, b: Native) => tagged(b).size - tagged(a).size)[0];
    // eslint-disable-next-line react/set-state-in-effect -- reset the draft on external page changes
    setPaperForm({
      title: main ? tagged(main).text : "",
      width: inspect.page.width,
      height: inspect.page.height,
      font: "Sans",
    });
    // Preserve unsaved paper/title drafts while other elements are edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutIndex, inspect?.page?.width, inspect?.page?.height]);
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("jwzt-active-skill", {
        detail: activeSkill
          ? `${activeSkill.title} · v${settings.skill?.version}`
          : "",
      }),
    );
  }, [activeSkill, settings.skill?.version]);
  useEffect(() => {
    // eslint-disable-next-line react/set-state-in-effect -- reset the draft on external element changes
    setForm({
      text: kind.text ?? kind.title ?? "",
      size:
        props.typography?.title?.size ??
        props.typography?.labels?.size ??
        kind.size ??
        (selected?.type === "legend" ? 12 : prefs.font_size),
      color: color(
        props.typography?.title?.color ??
          props.typography?.labels?.color ??
          kind.color ??
          kind.fill,
      ),
      font:
        props.typography?.title?.font_name ??
        props.typography?.labels?.font_name ??
        kind.font ??
        "Sans",
      x: props.x ?? 0,
      y: props.y ?? 0,
      w: props.w ?? 0,
      h: props.h ?? 0,
      units: kind.units || "Auto",
      divisions: kind.divisions || 2,
      visible: props.visible !== false,
    });
  }, [selected, props, kind, prefs.font_size]);
  useEffect(() => {
    if (!layer) return;
    const g = layer.renderer?.Graduated;
    // eslint-disable-next-line react/set-state-in-effect -- mirror committed native classification
    setStyle({
      field:
        g?.field ||
        layer.fields.find((f: Native) =>
          ["Double", "Int", "Integer", "Float"].includes(f.ty),
        )?.name ||
        "",
      classes: g?.classes || 6,
      method:
        g?.method === "Manual"
          ? "manual"
          : g?.method === "EqualInterval"
            ? "equalInterval"
            : g?.method === "Quantile"
              ? "quantile"
              : "naturalBreaks",
      ramp: g?.ramp?.Matplotlib || "Blues",
      breaks: g?.breaks?.join(", ") || "",
    });
    setUnit(settings.units[`${map?.index}:${layer.id}`] || "");
  }, [layer, map?.index, settings.units]);
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent).detail;
      void run(() => openDialog(d || "skills"));
    };
    window.addEventListener("jwzt-workbench-open", open);
    return () => window.removeEventListener("jwzt-workbench-open", open);
    // The listener only opens a dialog; all changing selections are read from the host.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);
  useEffect(() => {
    if (!dialog) return;
    oldFocus.current = document.activeElement as HTMLElement;
    dialogRef.current
      ?.querySelector<HTMLElement>("button,input,textarea,select")
      ?.focus();
    return () => oldFocus.current?.focus();
  }, [dialog]);
  async function run(fn: () => Promise<void>) {
    if (!host || busy.current) return;
    setError("");
    setWorking(true);
    busy.current = true;
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }
  async function persist(next: Settings) {
    if (!host) return;
    await host.flush();
    await api.put(base + "/workbench", {
      ...next,
      expected_revision: host.revision(),
    });
    setSettings(next);
    settingsRef.current = next;
  }
  async function mode(next: "focus" | "professional") {
    await host!.workbench({ focus: next === "focus" });
    await persist({ ...settingsRef.current, mode: next });
    setMobile(false);
  }
  async function transaction(fn: () => Promise<void>) {
    if (!host) return;
    if ((await host.assistantSnapshot()).busy)
      throw Error("请先等待当前 AI 任务完成");
    const snapshot = await host.snapshot();
    const preview = layoutIndex == null ? null : await host.preview();
    await host.transaction(fn);
    before.current = snapshot.text;
    after.current = (await host.snapshot()).text;
    setComparisonImage(
      preview
        ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(preview.svg)
        : "",
    );
    setUndo(true);
    setCompare(false);
  }
  async function chooseElement(id: number) {
    await host!.workbench({ selected: id });
    await refresh();
  }
  async function edit(move?: { dx?: number; dy?: number }) {
    if (!host || !selected || layoutIndex == null) return;
    const read = await host.command(
      "layout.inspect",
      { layout: layoutIndex },
      true,
    );
    const set: Native = {
      x: Number(form.x),
      y: Number(form.y),
      w: Number(form.w),
      h: Number(form.h),
      visible: form.visible,
    };
    const available: string[] = selected.editable || [];
    if (available.includes("title")) set.title = form.text;
    if (available.includes("text")) set.text = form.text;
    const sizeKey = available.includes("titleSize")
      ? "titleSize"
      : available.includes("labelSize")
        ? "labelSize"
        : available.includes("size")
          ? "size"
          : null;
    if (sizeKey) {
      set[sizeKey] = Number(form.size);
      set[sizeKey === "size" ? "color" : sizeKey.replace("Size", "Color")] =
        form.color;
      set[sizeKey === "size" ? "font" : sizeKey.replace("Size", "Font")] =
        form.font;
    }
    if (selected.type === "northArrow") set.fill = form.color;
    if (available.includes("units"))
      set.units = String(form.units).toLowerCase();
    if (available.includes("divisions")) set.divisions = Number(form.divisions);
    await transaction(async () => {
      await host.command("layout.edit", {
        layout: layoutIndex,
        expected: read.expected,
        edits: [{ element: selected.element, ...(move ? { move } : { set }) }],
      });
    });
    setNotice("已按实际毫米和字号更新；可撤销或对比修改前。");
  }
  async function classify() {
    if (!host || !layer || !style.field) throw Error("请选择数值字段");
    const count = Number(style.classes);
    if (!Number.isInteger(count) || count < 1 || count > 12)
      throw Error("类别数量须是 1–12 的整数");
    let fixedRange: number[] | undefined;
    if (style.method === "manual") {
      const breaks = String(style.breaks)
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map(Number);
      if (
        breaks.length !== count ||
        breaks.some(
          (v, i) => !Number.isFinite(v) || (i > 0 && v <= breaks[i - 1]),
        )
      )
        throw Error("固定断点须严格递增，且数量等于类别数量");
      const vals = finiteValues(
        JSON.parse((await host.snapshot()).text),
        map.index,
        layer.id,
        style.field,
      );
      let lo = Infinity;
      for (const v of vals) lo = Math.min(lo, v);
      fixedRange = [lo, breaks.at(-1)!];
    }
    await transaction(async () => {
      await host.command("map.activate", { name: map.name });
      await host.command("layer.symbology", {
        layer: layer.id,
        type: "graduated",
        field: style.field,
        classes: Number(style.classes),
        method: style.method,
        ramp: style.ramp,
        ...(style.method === "manual"
          ? {
              fixedRange,
              breaks: String(style.breaks)
                .split(/[,，\s]+/)
                .filter(Boolean)
                .map(Number),
            }
          : {}),
      });
    });
    await persist({
      ...settingsRef.current,
      units: {
        ...settingsRef.current.units,
        [`${map?.index}:${layer.id}`]: unit,
      },
    });
    setNotice("已更新真实分级，断点按引擎实际返回值显示。");
  }
  async function applyPage() {
    if (!host || !inspect || layoutIndex == null) return;
    const width = Number(paperForm.width),
      height = Number(paperForm.height);
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width < 20 ||
      height < 20 ||
      width > 2000 ||
      height > 2000
    )
      throw Error("纸张长宽须在 20–2000 mm 之间");
    const ratio = Math.min(
        width / inspect.page.width,
        height / inspect.page.height,
      ),
      dx = (width - inspect.page.width * ratio) / 2,
      dy = (height - inspect.page.height * ratio) / 2;
    const main = elements
      .filter((e) => e.type === "text")
      .sort((a, b) => tagged(b).size - tagged(a).size)[0];
    await transaction(async () => {
      const project = JSON.parse((await host.snapshot()).text);
      const mapNames = new Set(
        elements.filter((e) => e.type === "mapFrame").map((e) => tagged(e).map),
      );
      for (const m of project.maps.filter((m: Native) =>
        mapNames.has(m.name),
      )) {
        await host.command("map.activate", { name: m.name });
        for (const l of m.layers) {
          if (l.raster) continue;
          await host.command("labels.style", {
            layer: l.id,
            font: paperForm.font,
          });
          for (const c of l.labels?.classes || [])
            await host.command("labels.style", {
              layer: l.id,
              class: c.name,
              font: paperForm.font,
            });
        }
      }
      await host.command("map.activate", {
        name: native!.maps[native!.active_map].name,
      });
      await host.command("layout.page", { layout: layoutIndex, width, height });
      const read = await host.command(
        "layout.inspect",
        { layout: layoutIndex },
        true,
      );
      const edits = elements.map((e) => {
        const set: Native = {
          x: e.properties.x * ratio + dx,
          y: e.properties.y * ratio + dy,
          w: e.properties.w * ratio,
          h: e.properties.h * ratio,
        };
        if (e.type === "mapFrame") set.scale = tagged(e).scale / ratio;
        if (e.type === "text") set.font = paperForm.font;
        if (e.editable.includes("titleFont")) set.titleFont = paperForm.font;
        if (e.editable.includes("labelFont")) set.labelFont = paperForm.font;
        if (e.element === main?.element) set.text = paperForm.title;
        return { element: e.element, set };
      });
      await host.command("layout.edit", {
        layout: layoutIndex,
        expected: read.expected,
        edits,
      });
    });
    setNotice(
      "纸张、标题、布局与地图标注字体已更新；地图框保持原地理范围，请目视核对文字是否拥挤。",
    );
  }
  async function selectSkill(s: Skill, applyStyle = false) {
    if (applyStyle) {
      if (layoutIndex == null || !host)
        throw Error("请先打开需要沿用样式的图稿");
      const full = await api.get<Skill>(
        `/gis/skills/${s.id}?version=${s.version}`,
      );
      const encoded = full.resources?.["assets/figure-style.json"];
      if (!encoded) throw Error("Skill 未附带图稿样式");
      const preset = JSON.parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
        ),
      );
      if (
        preset.version !== 1 ||
        !Array.isArray(preset.elements) ||
        preset.elements.length > 1000
      )
        throw Error("不支持的图稿样式格式");
      const g = preset.renderer?.Graduated;
      if (
        g &&
        (!layer?.fields.some((f: Native) => f.name === g.field) ||
          !unit ||
          unit !== preset.unit)
      )
        throw Error(
          "当前图层需要匹配的指标字段及已声明单位；请先在数据页明确单位",
        );
      await transaction(async () => {
        if (preset.page)
          await host.command("layout.page", {
            layout: layoutIndex,
            width: preset.page.width,
            height: preset.page.height,
          });
        const read = await host.command(
          "layout.inspect",
          { layout: layoutIndex },
          true,
        );
        await host.command("layout.edit", {
          layout: layoutIndex,
          expected: read.expected,
          edits: visualEdits(preset.elements, read.elements),
        });
        if (g) {
          await host.command("map.activate", { name: map.name });
          await host.command("layer.symbology", {
            layer: layer.id,
            type: "graduated",
            field: g.field,
            method: "manual",
            breaks: g.breaks,
            fixedRange: [g.min, g.breaks.at(-1)],
            ramp: g.ramp?.Matplotlib || "Blues",
          });
          await copyColors(host, layer.id, g.symbols);
        }
      });
    }
    const next = {
      ...settingsRef.current,
      skill: { id: s.id, version: s.version },
      ...(s.category === "制图"
        ? { figure_skill: { id: s.id, version: s.version } }
        : {}),
    };
    await persist(next);
    const p = {
      ...prefs,
      recent_skills: [
        s.id,
        ...prefs.recent_skills.filter((id) => id !== s.id),
      ].slice(0, 20),
    };
    await api.put("/gis/preferences", p);
    setPrefs(p);
    setSkills((await api.get<{ items: Skill[] }>("/gis/skills")).items);
    setDialog("");
    setDraftSkill("");
    setNotice(`已选用 ${s.title} v${s.version}，下一次请求按需使用。`);
  }
  async function upload(file: File) {
    if (file.size > 20 * 1024 * 1024) throw Error("此入口单文件最大 20 MiB");
    if (!local) {
      const data = new FormData();
      data.append("file", file);
      const response = await fetch(SERVICE_PREFIX + "/api" + base + "/materials", {
        method: "POST",
        body: data,
      });
      if (!response.ok) throw await apiError(response, "数据上传失败");
    }
    await host!.importMaterial(
      file.name,
      Array.from(new Uint8Array(await file.arrayBuffer())),
    );
  }
  async function generate() {
    if (!request.trim()) throw Error("请描述制图或分析要求");
    if (newFile) await upload(newFile);
    const n = await host!.workbench();
    if (!n.maps.some((m: Native) => m.layers.length))
      throw Error("请先添加数据");
    await mode("focus");
    await host!.flush();
    const a = await host!.assistantSnapshot();
    await host!.assistantPane({ open: true });
    await host!.assistantAction({
      action: "send",
      generation: a.generation,
      text: `${request}\n图稿标题：${newTitle || title}。用户未明确指定时，默认采用：${papers[prefs.paper]}，文字 ${prefs.font_size} pt，字体 ${prefs.font}；上文用户明确要求优先。缺少影响科研结论的字段/单位时先澄清；请实际使用工具，完成后核验。`,
    });
    setDialog("");
  }
  async function version() {
    await host!.flush();
    await api.post(base + "/versions", {
      name: versionName || `图稿版本 ${new Date().toLocaleString()}`,
      expected_revision: host!.revision(),
    });
    setVersions((await api.get<{ items: Native[] }>(base + "/versions")).items);
    setNotice("已保留不可变工程快照。");
  }
  async function openDialog(name: string) {
    if (local && name === "versions") { local.versions(); return; }
    if ((HARNESS_MODE || local) && name === "summary") {
      await host!.assistantAction({ action: "send", text: "请根据当前会话总结科研绘图任务：区分实际完成、失败、未核验与下一步。若适合复用，请提炼为标准 SKILL.md 草稿，剔除私有数据和一次性参数；不执行旧对话里的操作。草稿由我在 GIS Skill 库中检查并导入。" });
      return;
    }
    if (name === "skills") {
      setDraftSkill("");
      setDraftHasStyle(false);
    }
    if (name === "saveStyle") {
      if ((await host!.workbench()).active_layout == null)
        throw Error("请先打开需要保存样式的图稿");
      setDraftHasStyle(true);
      setDraftSkill(
        `---\nname: my-figure-style-${crypto.randomUUID().slice(0, 6)}\ndescription: 按保存的图稿样式制作同类科研地图\nmetadata:\n  jwzt-display-name: 我的图稿样式\n  jwzt-category: 制图\n---\n\n先确认字段与单位。按需读取 assets/figure-style.json，使用真实布局工具调整；保留源数据。最后核对图例、比例尺和导出结果。`,
      );
      setDialog("skills");
      return;
    }
    setError("");
    setDialog(name);
    if (name === "versions")
      setVersions(
        (await api.get<{ items: Native[] }>(base + "/versions")).items,
      );
    if (name === "summary") {
      await host!.flush();
      const a = await host!.assistantSnapshot();
      if (a.busy) throw Error("请先等待当前任务完成，再总结对话");
      setHistory(a.history || []);
      setChosenChats(
        a.conversation?.entries?.length
          ? [-1]
          : a.history?.length
            ? [a.history.at(-1).id]
            : [],
      );
      setSummary("");
    }
    if (name === "skills")
      setSkills((await api.get<{ items: Skill[] }>("/gis/skills")).items);
  }
  async function summarize(makeSkill: boolean) {
    await host!.flush();
    const result = await api.post<{ text: string }>(
      base + "/conversation-summary",
      {
        conversations: chosenChats,
        range: summaryRange,
        skill: makeSkill,
        expected_revision: host!.revision(),
      },
    );
    if (makeSkill) {
      setDraftHasStyle(false);
      setDraftSkill(
        result.text
          .replace(/^```(?:markdown|md)?\s*\n/, "")
          .replace(/\n```\s*$/, ""),
      );
      setDialog("skills");
    } else setSummary(result.text);
  }
  async function exportNow() {
    await host!.flush();
    const result = await host!.exportFigure(
      layoutIndex == null ? "map" : "layout",
      format,
      layoutIndex == null ? undefined : prefs.dpi,
    );
    setExported(result);
    const response = await fetch(result.url);
    if (!response.ok) throw await apiError(response, "导出下载失败");
    download(await response.blob(), `${filename || "图稿"}.${format}`);
    if (!local) await version();
  }
  async function toggleCompare() {
    if (!comparisonImage) throw Error("修改前没有可预览的布局");
    setCompare(!compare);
  }
  async function undoLast() {
    if (!before.current || !after.current || !host) return;
    const current = await host.snapshot();
    if (geometryKey(current.text) !== geometryKey(after.current))
      throw Error(
        "图稿已有其他修改。为避免覆盖，请在完整 GIS 使用撤销或恢复已保留的版本。",
      );
    const restored = JSON.parse(before.current),
      latest = JSON.parse(current.text);
    for (const key of Object.keys(latest).filter((k) => k.startsWith("_host_")))
      restored[key] = latest[key];
    await host.importProject(JSON.stringify(restored));
    before.current = null;
    setUndo(false);
    setCompare(false);
    setComparisonImage("");
  }
  async function toggleTheme() {
    const target = !dark;
    await transitionTheme(() => host!.setTheme(target));
    const p = { ...prefs, theme: target ? "dark" : "light" } as Preferences;
    setPrefs(p);
    await api.put("/gis/preferences", p);
  }
  const titles: Record<string, string> = {
    changes: "本图与保存样式的区别",
    skillDetails: "当前图稿 Skill",
    skills: "Skill 库",
    preferences: "偏好设置",
    methods: "这张图是怎么画出来的",
    new: "从数据和要求开始",
    versions: "版本与复现",
    export: "导出图稿",
    series: "系列图的一致性规则",
    replace: "替换数据并沿用样式",
    summary: "总结对话与提炼 Skill",
  };
  return (
    <>
      <header className="wb-appbar">
        <div className="wb-brand">
          <img
            src={
              dark
                ? siteAsset("/brand/icon-white.svg")
                : siteAsset("/brand/icon.svg")
            }
            alt="经纬知图标志"
          />
          <strong>经纬知图</strong>
        </div>
        <div className="wb-modes" aria-label="工作方式">
          {[
            ["focus", "专注制图"],
            ["professional", "完整 GIS"],
          ].map(([id, label]) => (
            <button
              key={id}
              disabled={!ready || locked}
              className={settings.mode === id ? "active" : ""}
              onClick={() =>
                void run(() => mode(id as "focus" | "professional"))
              }
            >
              {label}
            </button>
          ))}
        </div>
        <ProjectMenu title={title} saved={saved} actions={{ ...projectActions, busy: projectActions.busy || locked || !ready }}
          onAll={onProjects} onSave={onSave} onBackup={() => void run(async () => { await host?.downloadProject(); })}/>
        <button className="wb-command-search" aria-label="命令搜索" title="命令搜索（⌘K / Ctrl+K）" disabled={!ready}
          onClick={() => void run(async () => { await host?.commandSearch(); })}>
          <Icon name="search"/><span>命令搜索</span>
        </button>
        <button className="wb-saved" onClick={onSave}>
          {saved}
        </button>
        <div className="wb-top-actions">
          <button
            className="wb-theme"
            role="switch"
            aria-label="浅色主题"
            aria-checked={!dark}
            onClick={() => void run(toggleTheme)}
          >
            <span className="wb-thumb" />
            <span>深色</span>
            <span>浅色</span>
          </button>
          <button onClick={() => void run(() => openDialog("skills"))}>
            <Icon name="file" />
            Skill 库
          </button>
          <button className="wb-action-exports" onClick={onExports}>
            <Icon name="history" />
            导出记录
          </button>
          <button className="wb-action-versions" onClick={() => void run(() => openDialog("versions"))}>
            <Icon name="history" />
            版本与复现
          </button>
          <button
            className="primary"
            onClick={() => void run(() => openDialog("export"))}
          >
            <Icon name="download" />
            导出图稿
          </button>
          <button className="wb-action-preferences" onClick={() => setDialog("preferences")}>
            <Icon name="settings" />
            <span>偏好设置</span>
          </button>
        </div>
        <details className="wb-more" onClick={e => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.open = false; }}>
          <summary aria-label="更多选项">⋯</summary>
          <div>
            <button className="wb-overflow-theme" disabled={!ready} onClick={() => void run(toggleTheme)}>切换为{dark ? "浅色" : "深色"}主题</button>
            <button className="wb-overflow-exports" onClick={onExports}>导出记录</button>
            {["skills", "versions", "export", "preferences", "summary"].map(
              (d) => (
                <button key={d} className={`wb-overflow-${d}`} onClick={() => void run(() => openDialog(d))}>
                  {titles[d]}
                </button>
              ),
            )}
            <button onClick={onAccount}>账号与额度</button>
          </div>
        </details>
      </header>
      {settings.mode === "focus" && (
        <>
          <aside
            className={`wb-inspector${mobile ? " mobile-open" : ""}`}
            aria-label="图稿编辑"
          >
            <div className="wb-inspector-heading">
              <h1>修改图稿</h1>
              <button title="制图说明" onClick={() => setDialog("methods")}>
                ⓘ
              </button>
              <button
                className="wb-mobile-close"
                onClick={() => setMobile(false)}
              >
                ×
              </button>
            </div>
            <details className="wb-scheme">
              <summary>
                <span>制图 Skill</span>
                <b>{figureSkill?.title || "尚未选用"}</b>
              </summary>
              <p>
                {figureSkill?.description ||
                  "选择可复用的规则与流程，或直接告诉助手要求。"}
              </p>
              <button onClick={() => void run(() => openDialog("skills"))}>
                选择 Skill
              </button>
              {figureSkill && (
                <span className="wb-muted">
                  {figureSkill.builtin ? "内置" : "我的"} · v
                  {settings.figure_skill?.version}
                </span>
              )}
              {styleBaseline && (
                <button onClick={() => setDialog("changes")}>
                  {differences.unverified.length
                    ? "样式比较有未覆盖项 · 查看"
                    : differences.changes.length
                      ? `样式参数差异 ${differences.changes.length} 项 · 查看`
                      : "已比较样式参数一致 · 查看"}
                </button>
              )}
              {figureSkill && (
                <button onClick={() => setDialog("skillDetails")}>
                  查看内容
                </button>
              )}
            </details>
            <div className="wb-tabs" role="tablist">
              {[
                ["layout", "文字图例"],
                ["style", "地图颜色"],
                ["data", "数据"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={tab === id}
                  className={tab === id ? "active" : ""}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="wb-inspector-scroll">
              {tab === "layout" &&
                (layoutIndex == null ? (
                  <div className="wb-empty">
                    <p>
                      还没有图稿。添加数据并描述要求，助手会生成可编辑布局。
                    </p>
                    <button
                      className="primary"
                      onClick={() => setDialog("new")}
                    >
                      创建图稿
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="wb-muted">先选要改的内容，也可以直接点图。</p>
                    <div className="wb-elements">
                      {elements
                        .filter((e) =>
                          ["text", "legend", "scaleBar", "northArrow"].includes(
                            e.type,
                          ),
                        )
                        .map((e) => (
                          <button
                            key={e.element}
                            className={
                              selected?.element === e.element ? "active" : ""
                            }
                            onClick={() =>
                              void run(() => chooseElement(e.element))
                            }
                          >
                            {e.type === "text"
                              ? tagged(e).size >= 18
                                ? "标题"
                                : "说明文字"
                              : names[e.type] || e.properties.name}{" "}
                            {elements.filter((v) => v.type === e.type).length >
                            1
                              ? e.element
                              : ""}
                          </button>
                        ))}
                    </div>
                    {selected && (
                      <>
                        <label>
                          <b>
                            {names[selected.type] || selected.properties.name}
                          </b>
                          {selected.editable.some((k: string) =>
                            ["text", "title"].includes(k),
                          ) && (
                            <input
                              aria-label="元素文字"
                              value={form.text ?? ""}
                              onChange={(e) =>
                                setForm({ ...form, text: e.target.value })
                              }
                            />
                          )}
                        </label>
                        {selected.editable.some((k: string) =>
                          ["size", "titleSize", "labelSize"].includes(k),
                        ) && (
                          <>
                            <div className="wb-two">
                              <label>
                                字号 · pt
                                <input
                                  aria-label="元素字号"
                                  type="number"
                                  min="1"
                                  max="72"
                                  step=".5"
                                  value={form.size ?? 9}
                                  onChange={(e) =>
                                    setForm({ ...form, size: e.target.value })
                                  }
                                />
                              </label>
                              <label>
                                文字颜色
                                <input
                                  type="color"
                                  aria-label="文字颜色"
                                  value={form.color || "#222222"}
                                  onChange={(e) =>
                                    setForm({ ...form, color: e.target.value })
                                  }
                                />
                                <small className="wb-color-value">
                                  {form.color || "#222222"}
                                </small>
                              </label>
                            </div>
                            <label>
                              字体
                              <select
                                value={form.font || "Sans"}
                                onChange={(e) =>
                                  setForm({ ...form, font: e.target.value })
                                }
                              >
                                <option value="Sans">无衬线</option>
                                <option
                                  value="Serif"
                                  disabled={!serifAvailable}
                                >
                                  {serifAvailable
                                    ? "衬线"
                                    : "衬线（当前环境未安装）"}
                                </option>
                                {fonts.map((f) => (
                                  <option key={f} value={f}>
                                    {f}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </>
                        )}
                        {selected.type === "northArrow" && (
                          <label>
                            填充颜色
                            <input
                              type="color"
                              value={form.color || "#222222"}
                              onChange={(e) =>
                                setForm({ ...form, color: e.target.value })
                              }
                            />
                          </label>
                        )}
                        {selected.type === "scaleBar" && (
                          <div className="wb-two">
                            <label>
                              距离单位
                              <select
                                value={form.units}
                                onChange={(e) =>
                                  setForm({ ...form, units: e.target.value })
                                }
                              >
                                {[
                                  "Auto",
                                  "Kilometers",
                                  "Meters",
                                  "Miles",
                                  "Feet",
                                ].map((v) => (
                                  <option key={v}>{v}</option>
                                ))}
                              </select>
                            </label>
                            <label>
                              分格
                              <input
                                type="number"
                                min="1"
                                max="10"
                                value={form.divisions || 2}
                                onChange={(e) =>
                                  setForm({
                                    ...form,
                                    divisions: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                        )}
                        <details className="wb-position">
                          <summary>位置微调</summary>
                          <label>
                            每次移动
                            <select
                              value={step}
                              onChange={(e) => setStep(Number(e.target.value))}
                            >
                              {[0.5, 1, 2].map((n) => (
                                <option key={n} value={n}>
                                  {n} mm
                                </option>
                              ))}
                            </select>
                          </label>
                          <div className="wb-nudge">
                            {[
                              ["←", -1, 0],
                              ["↑", 0, -1],
                              ["↓", 0, 1],
                              ["→", 1, 0],
                            ].map(([label, x, y]) => (
                              <button
                                key={label}
                                disabled={locked}
                                onClick={() =>
                                  void run(() =>
                                    edit({
                                      dx: Number(x) * step,
                                      dy: Number(y) * step,
                                    }),
                                  )
                                }
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <div className="wb-two">
                            {[
                              ["x", "横向 X"],
                              ["y", "纵向 Y"],
                              ["w", "宽"],
                              ["h", "高"],
                            ].map(([k, n]) => (
                              <label key={k}>
                                {n} · mm
                                <input
                                  type="number"
                                  step=".1"
                                  value={form[k] ?? 0}
                                  onChange={(e) =>
                                    setForm({ ...form, [k]: e.target.value })
                                  }
                                />
                              </label>
                            ))}
                          </div>
                        </details>
                        <label className="wb-check">
                          <input
                            type="checkbox"
                            checked={form.visible ?? true}
                            onChange={(e) =>
                              setForm({ ...form, visible: e.target.checked })
                            }
                          />
                          显示此元素
                        </label>
                        <button
                          className="primary wb-wide"
                          disabled={locked}
                          onClick={() => void run(() => edit())}
                        >
                          应用到{names[selected.type] || "元素"}
                        </button>
                      </>
                    )}
                  </>
                ))}
              {tab === "layout" && layoutIndex != null && (
                <>
                  <details className="wb-position">
                    <summary>纸张与全图字体</summary>
                    <label>
                      图稿标题
                      <input
                        value={paperForm.title}
                        onChange={(e) =>
                          setPaperForm({ ...paperForm, title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      版面规格
                      <select
                        aria-label="版面规格"
                        value={`${paperForm.width}x${paperForm.height}`}
                        onChange={(e) => {
                          const [width, height] = e.target.value
                            .split("x")
                            .map(Number);
                          setPaperForm({ ...paperForm, width, height });
                        }}
                      >
                        <option
                          value={`${paperForm.width}x${paperForm.height}`}
                        >
                          当前 · {paperForm.width} × {paperForm.height} mm
                        </option>
                        {[
                          [190, 199, "双栏"],
                          [90, 110, "单栏"],
                          [140, 165, "1.5 栏"],
                          [210, 297, "A4"],
                          [297, 420, "A3"],
                        ].map(([w, h, t]) => (
                          <option key={t} value={`${w}x${h}`}>
                            {t} · {w} × {h} mm
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="wb-two">
                      <label>
                        宽 · mm
                        <input
                          type="number"
                          value={paperForm.width}
                          onChange={(e) =>
                            setPaperForm({
                              ...paperForm,
                              width: e.target.value,
                            })
                          }
                        />
                      </label>
                      <label>
                        高 · mm
                        <input
                          type="number"
                          value={paperForm.height}
                          onChange={(e) =>
                            setPaperForm({
                              ...paperForm,
                              height: e.target.value,
                            })
                          }
                        />
                      </label>
                    </div>
                    <label>
                      布局字体
                      <select
                        aria-label="布局字体"
                        value={paperForm.font}
                        onChange={(e) =>
                          setPaperForm({ ...paperForm, font: e.target.value })
                        }
                      >
                        <option value="Sans">无衬线</option>
                        <option value="Serif" disabled={!serifAvailable}>
                          {serifAvailable ? "衬线" : "衬线（当前环境未安装）"}
                        </option>
                        {fonts.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="wb-wide"
                      disabled={locked}
                      onClick={() => void run(applyPage)}
                    >
                      应用纸张与全图字体
                    </button>
                  </details>
                  <button
                    className="wb-text-link"
                    onClick={() => void run(() => mode("professional"))}
                  >
                    打开完整 GIS，编辑更多地图细节 ›
                  </button>
                </>
              )}
              {(tab === "style" || tab === "data") && (
                <>
                  <label>
                    使用哪个图层
                    <select
                      aria-label="使用哪个图层"
                      value={layer?.id ?? ""}
                      onChange={(e) => setLayerId(Number(e.target.value))}
                    >
                      {layers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ·{" "}
                          {l.kind === "raster"
                            ? "栅格"
                            : `${l.count_scope === "loaded" ? "已载入 " : ""}${l.count} 要素`}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!layer ? (
                    <p>请先添加数据。</p>
                  ) : (
                    <>
                      <div className="wb-two">
                        <label>
                          着色指标
                          <select
                            aria-label="着色指标"
                            value={style.field}
                            onChange={(e) =>
                              setStyle({ ...style, field: e.target.value })
                            }
                          >
                            <option value="">选择数值字段</option>
                            {layer.fields
                              .filter((f: Native) =>
                                [
                                  "Double",
                                  "Int",
                                  "Integer",
                                  "Float",
                                  "Long",
                                ].includes(f.ty),
                              )
                              .map((f: Native) => (
                                <option key={f.name}>{f.name}</option>
                              ))}
                          </select>
                        </label>
                        <label>
                          指标单位
                          <input
                            value={unit}
                            placeholder="请明确单位"
                            onChange={(e) => setUnit(e.target.value)}
                          />
                        </label>
                      </div>
                      {tab === "style" ? (
                        <>
                          <div className="wb-two">
                            <label>
                              分级方法
                              <select
                                aria-label="分级方法"
                                value={style.method}
                                onChange={(e) =>
                                  setStyle({ ...style, method: e.target.value })
                                }
                              >
                                <option value="naturalBreaks">自然断点</option>
                                <option value="equalInterval">等距分级</option>
                                <option value="quantile">分位数</option>
                                <option value="manual">固定断点</option>
                              </select>
                            </label>
                            <label>
                              类别数量
                              <input
                                type="number"
                                min="1"
                                max="12"
                                aria-label="类别数量"
                                value={style.classes}
                                onChange={(e) =>
                                  setStyle({
                                    ...style,
                                    classes: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <label>
                            当前色带
                            <select
                              aria-label="当前色带"
                              value={style.ramp}
                              onChange={(e) =>
                                setStyle({ ...style, ramp: e.target.value })
                              }
                            >
                              {[
                                "Blues",
                                "Greens",
                                "Oranges",
                                "Reds",
                                "Viridis",
                                "RdBu",
                              ].map((v) => (
                                <option key={v}>{v}</option>
                              ))}
                            </select>
                          </label>
                          <div
                            className="wb-palette"
                            aria-label="当前已应用颜色"
                          >
                            {(layer.renderer?.Graduated?.symbols || []).map(
                              (symbol: Native, i: number) => (
                                <i
                                  key={i}
                                  style={{ background: color(symbol.fill) }}
                                />
                              ),
                            )}
                          </div>
                          {layer.renderer?.Graduated && (
                            <table className="wb-class-table">
                              <thead>
                                <tr>
                                  <th>颜色</th>
                                  <th>
                                    {layer.renderer.Graduated.field} 区间
                                    {unit ? " / " + unit : ""}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {layer.renderer.Graduated.breaks.map(
                                  (v: number, i: number) => (
                                    <tr key={i}>
                                      <td>
                                        <i
                                          style={{
                                            background: color(
                                              layer.renderer.Graduated.symbols[
                                                i
                                              ]?.fill,
                                            ),
                                          }}
                                        />
                                      </td>
                                      <td>
                                        {Number(
                                          i
                                            ? layer.renderer.Graduated.breaks[
                                                i - 1
                                              ]
                                            : layer.renderer.Graduated.min,
                                        ).toPrecision(5)}{" "}
                                        – {v.toPrecision(5)}
                                      </td>
                                    </tr>
                                  ),
                                )}
                              </tbody>
                            </table>
                          )}
                          <label>
                            实际断点
                            {style.method === "manual" ? (
                              <textarea
                                rows={3}
                                value={style.breaks}
                                onChange={(e) =>
                                  setStyle({ ...style, breaks: e.target.value })
                                }
                              />
                            ) : (
                              <p>
                                {layer.renderer?.Graduated?.breaks
                                  ?.map((v: number) => v.toPrecision(6))
                                  .join(" / ") || "尚未分级"}
                              </p>
                            )}
                          </label>
                          <button
                            className="primary wb-wide"
                            disabled={locked || !style.field}
                            onClick={() => void run(classify)}
                          >
                            应用配色与分级
                          </button>
                          <button
                            className="wb-wide"
                            onClick={() => setDialog("series")}
                          >
                            让多张图使用一致的分级
                          </button>
                        </>
                      ) : (
                        <>
                          <p className="wb-muted">
                            字段顺序沿用源数据。指标单位由你明确，不从字段名猜测。
                          </p>
                          <button
                            className="wb-wide"
                            onClick={() => setDialog("replace")}
                          >
                            替换数据，保留样式
                          </button>
                          <button className="wb-wide" onClick={onMaterials}>
                            添加 / 查看工程数据
                          </button>
                          <button
                            className="wb-wide"
                            onClick={() =>
                              void run(async () => {
                                await persist({
                                  ...settingsRef.current,
                                  units: {
                                    ...settingsRef.current.units,
                                    [`${map?.index}:${layer.id}`]: unit,
                                  },
                                });
                                setNotice("已保存指标单位说明");
                              })
                            }
                          >
                            保存单位说明
                          </button>
                        </>
                      )}
                    </>
                  )}
                </>
              )}
              <button
                className="wb-text-link"
                onClick={() => setDialog("methods")}
              >
                查看数据与计算口径
              </button>
            </div>
            <div className="wb-panel-bottom">
              {layoutIndex != null && (
                <button
                  aria-label="保存这套样式"
                  onClick={() => void run(() => openDialog("saveStyle"))}
                >
                  <Icon name="bookmark" />
                  保存这套样式
                </button>
              )}
            </div>
          </aside>
          <div className="wb-stagebar">
            <button
              className="wb-mobile-settings"
              onClick={() => setMobile(!mobile)}
            >
              图稿设置
            </button>
            <select
              aria-label="当前图稿"
              value={layoutIndex ?? ""}
              onChange={(e) =>
                void run(async () => {
                  await host!.command("layout.activate", {
                    layout: Number(e.target.value),
                  });
                  await refresh();
                })
              }
            >
              <option value="" disabled>
                当前地图 · 尚无图稿
              </option>
              {(native?.layouts || []).map((l: Native, i: number) => (
                <option key={i} value={i}>
                  {l.name}
                </option>
              ))}
            </select>
            <button title="新建图稿" onClick={() => setDialog("new")}>
              ＋
            </button>
            <span className="wb-stage-spacer" />
            <button
              disabled={!undo || working}
              onClick={() => void run(undoLast)}
            >
              撤销
            </button>
            <button
              disabled={!undo || !comparisonImage || working}
              className={compare ? "active" : ""}
              onClick={() => void run(toggleCompare)}
            >
              {compare ? "返回修改后" : "对比修改前"}
            </button>
            <button onClick={() => setDialog("series")}>系列图</button>
            <button onClick={() => setDialog("methods")}>说明</button>
          </div>
        </>
      )}
      {compare && comparisonImage && (
        <div className="wb-comparison" aria-label="修改前图稿，只读预览">
          <span>
            修改前 · 只读预览
            <button onClick={() => setCompare(false)}>返回修改后</button>
          </span>
          <img src={comparisonImage} alt="修改前图稿" />
        </div>
      )}
      {settings.mode === "focus" &&
        Array.isArray(settings.series.layouts) &&
        settings.series.layouts.length > 1 && (
          <div className="wb-series-strip" aria-label="系列图切换">
            <span>系列图</span>
            {settings.series.layouts.map((index) => {
              const layout = native?.layouts?.[Number(index)];
              return layout ? (
                <button
                  key={Number(index)}
                  className={layoutIndex === Number(index) ? "active" : ""}
                  aria-pressed={layoutIndex === Number(index)}
                  onClick={() =>
                    void run(async () => {
                      await host!.command("layout.activate", {
                        layout: Number(index),
                      });
                      await refresh();
                    })
                  }
                >
                  {layout.name}
                </button>
              ) : null;
            })}
            <button onClick={() => setDialog("series")}>统一规则 ⌄</button>
          </div>
        )}
      {settings.mode === "focus" && layoutIndex != null && (
        <div className="wb-canvas-footer">
          <span>
            {inspect?.page?.width} × {inspect?.page?.height} mm ·
            拖动元素，Shift 拖动地图
          </span>
          <div>
            <button
              aria-label="缩小图稿"
              onClick={() =>
                void run(async () => {
                  await host!.workbench({ view: "out" });
                })
              }
            >
              −
            </button>
            <button
              onClick={() =>
                void run(async () => {
                  await host!.workbench({ view: "fit" });
                })
              }
            >
              适合窗口
            </button>
            <button
              aria-label="放大图稿"
              onClick={() =>
                void run(async () => {
                  await host!.workbench({ view: "in" });
                })
              }
            >
              ＋
            </button>
          </div>
        </div>
      )}
      {notice && (
        <div className="wb-toast" role="status">
          {notice}
          <button onClick={() => setNotice("")}>×</button>
        </div>
      )}
      {error && !dialog && (
        <div className="wb-toast wb-error" role="alert">
          {error}
          <button onClick={() => setError("")}>×</button>
        </div>
      )}
      {working && <div className="wb-busy-blocker" aria-hidden="true" />}
      {working && (
        <div className="wb-working" aria-live="polite">
          <span className="square-progress">
            {Array.from({ length: 8 }, (_, i) => (
              <i key={i} style={{ animationDelay: `${i * 0.12}s` }} />
            ))}
          </span>
          正在处理…
        </div>
      )}
      {dialog && (
        <div
          className="wb-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wb-dialog-title"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !working) setDialog("");
            if (e.key === "Tab") {
              const items = Array.from(
                dialogRef.current?.querySelectorAll<HTMLElement>(
                  "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary",
                ) || [],
              ).filter((el) => el.getClientRects().length);
              if (e.shiftKey && document.activeElement === items[0]) {
                e.preventDefault();
                items.at(-1)?.focus();
              } else if (
                !e.shiftKey &&
                document.activeElement === items.at(-1)
              ) {
                e.preventDefault();
                items[0]?.focus();
              }
            }
          }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !working) setDialog("");
          }}
        >
          <div ref={dialogRef} className="wb-dialog">
            <div className="wb-dialog-head">
              <h2 id="wb-dialog-title">{titles[dialog]}</h2>
              <button
                disabled={working}
                aria-label="关闭工作台面板"
                onClick={() => setDialog("")}
              >
                ×
              </button>
            </div>
            {error && (
              <p className="wb-error" role="alert">
                {error}
              </p>
            )}
            {(dialog === "skills" || dialog === "skillDetails") && (
              <SkillsDialog
                localFiles={local?.skillFiles}
                selected={settings.skill}
                initialChoice={
                  dialog === "skillDetails" ? settings.figure_skill : undefined
                }
                recent={prefs.recent_skills}
                onSelect={selectSkill}
                onClear={async () => {
                  await persist({ ...settingsRef.current, skill: null });
                  setDialog("");
                  setNotice(
                    "已取消工程助手的固定 Skill；仍可按任务需要读取合适的 Skill。",
                  );
                }}
                initialDraft={
                  dialog === "skills" ? draftSkill || undefined : undefined
                }
                initialStyle={dialog === "skills" && draftHasStyle}
                style={
                  layoutIndex != null
                    ? {
                        version: 1,
                        page: inspect?.page,
                        source: { workspace: host?.workspace, layout: inspect?.persistentId },
                        elements: elements.map((e) => ({
                          element: e.element,
                          type: e.type,
                          properties: e.properties,
                        })),
                        renderer: layer?.renderer,
                        unit,
                      }
                    : undefined
                }
              />
            )}
            {dialog === "changes" && (
              <>
                <p>对照工程固定的 Skill 样式参数；不代表完整工程变化或科学 QA，查看不会恢复或覆盖图稿。</p>
                {differences.unverified.map((reason, i) => <p key={i} role="status">{reason}</p>)}
                <table>
                  <thead>
                    <tr>
                      <th>设置</th>
                      <th>保存时</th>
                      <th>当前图稿</th>
                    </tr>
                  </thead>
                  <tbody>
                    {differences.changes.map((d, i) => (
                      <tr key={i}>
                        <td>{d.label}</td>
                        <td>{d.before}</td>
                        <td>{d.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {dialog === "preferences" && (
              <>
                <p>新建图稿时使用这些偏好，不覆盖已有图稿。</p>
                <p><a href={siteAsset("/manual/zh/")} target="_blank" rel="noreferrer">使用文档 · 中文 / English</a></p>
                <div className="wb-two">
                  <label>
                    默认字体
                    <select
                      value={prefs.font}
                      onChange={(e) =>
                        setPrefs({ ...prefs, font: e.target.value })
                      }
                    >
                      <option value="Sans">无衬线</option>
                      <option value="Serif" disabled={!serifAvailable}>
                        {serifAvailable ? "衬线" : "衬线（当前环境未安装）"}
                      </option>
                      {fonts.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    字号 · pt
                    <input
                      type="number"
                      min="5"
                      max="72"
                      value={prefs.font_size}
                      onChange={(e) =>
                        setPrefs({
                          ...prefs,
                          font_size: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    默认图幅
                    <select
                      value={prefs.paper}
                      onChange={(e) =>
                        setPrefs({ ...prefs, paper: e.target.value })
                      }
                    >
                      {Object.entries(papers).map(([id, n]) => (
                        <option key={id} value={id}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    导出 DPI
                    <select
                      aria-label="分辨率"
                      value={prefs.dpi}
                      onChange={(e) =>
                        setPrefs({ ...prefs, dpi: Number(e.target.value) })
                      }
                    >
                      {[150, 300, 600].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    启动工作方式
                    <select
                      value={prefs.mode}
                      onChange={(e) =>
                        setPrefs({
                          ...prefs,
                          mode: e.target.value as Preferences["mode"],
                        })
                      }
                    >
                      <option value="focus">专注制图</option>
                      <option value="professional">完整 GIS</option>
                    </select>
                  </label>
                </div>
                <div className="wb-actions">
                  <button
                    className="primary"
                    onClick={() =>
                      void run(async () => {
                        await api.put("/gis/preferences", prefs);
                        setDialog("");
                        setNotice("偏好已保存到当前账号");
                      })
                    }
                  >
                    保存偏好
                  </button>
                  <button
                    onClick={() => {
                      setDialog("");
                      onConnection();
                    }}
                  >
                    AI 连接与 API Key
                  </button>
                  <button
                    onClick={() => {
                      setDialog("");
                      onAccount();
                    }}
                  >
                    账号与额度
                  </button>
                </div>
              </>
            )}
            {dialog === "new" && (
              <>
                <label>
                  数据来源
                  <input
                    type="file"
                    accept=".geojson,.json,.zip,.gpkg,.tif,.tiff,.csv"
                    onChange={(e) => setNewFile(e.target.files?.[0] || null)}
                  />
                  <small>
                    {newFile ? newFile.name : "未选择新文件时使用当前工程图层"}
                  </small>
                </label>
                <div className="wb-two">
                  <label>
                    图稿标题
                    <input
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                    />
                  </label>
                  <label>
                    当前 Skill
                    <button
                      onClick={() => void run(() => openDialog("skills"))}
                    >
                      {activeSkill?.title || "选择 Skill"}
                    </button>
                  </label>
                </div>
                <label>
                  告诉助手你的要求
                  <textarea
                    rows={4}
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                    placeholder="例如：按村界面积分六类，用蓝色，论文双栏，图例标题标 km²。"
                  />
                </label>
                <button
                  className="primary"
                  disabled={working || !request.trim()}
                  onClick={() => void run(generate)}
                >
                  开始分析与制图
                </button>
              </>
            )}
            {dialog === "methods" && (
              <>
                <p>以下从当前工程回读。参数存在不等于科学事实已经核验。</p>
                <table>
                  <tbody>
                    <tr>
                      <th>工程</th>
                      <td>
                        {title} · 版本 {host?.revision()}
                      </td>
                    </tr>
                    <tr>
                      <th>显示投影</th>
                      <td>{JSON.stringify(map?.projection || "未知")}</td>
                    </tr>
                    <tr>
                      <th>图层 / 要素</th>
                      <td>
                        {layers.map((l) => `${l.name}：${l.count}`).join("；")}
                      </td>
                    </tr>
                    <tr>
                      <th>分类字段 / 单位</th>
                      <td>
                        {layer?.renderer?.Graduated?.field || "未分级"} /{" "}
                        {settings.units[`${map?.index}:${layer?.id}`] ||
                          "未声明"}
                      </td>
                    </tr>
                    <tr>
                      <th>方法与断点</th>
                      <td>
                        {layer?.renderer?.Graduated ? (
                          <>
                            {(
                              {
                                NaturalBreaks: "自然断点",
                                EqualInterval: "等距分级",
                                Quantile: "分位数",
                                Manual: "固定断点",
                              } as Record<string, string>
                            )[layer.renderer.Graduated.method] ||
                              layer.renderer.Graduated.method}
                            {` · ${layer.renderer.Graduated.classes} 类`}
                            <br />
                            {`实际上界：${layer.renderer.Graduated.breaks.join("、")}`}
                            <br />
                            {`色带：${layer.renderer.Graduated.ramp?.Matplotlib || "自定义"}`}
                          </>
                        ) : (
                          "未分级"
                        )}
                      </td>
                    </tr>
                    <tr>
                      <th>纸张</th>
                      <td>
                        {inspect?.page
                          ? `${inspect.page.width} × ${inspect.page.height} mm`
                          : "无布局"}
                      </td>
                    </tr>
                    <tr>
                      <th>图稿 Skill</th>
                      <td>
                        {figureSkill?.title || "未选择"}{" "}
                        {settings.figure_skill
                          ? `v${settings.figure_skill.version}`
                          : ""}
                      </td>
                    </tr>
                    <tr>
                      <th>几何 / 拓扑 / 测量方法</th>
                      <td>
                        请以实际执行工具记录核验；仅本面板不能证明已通过。
                      </td>
                    </tr>
                  </tbody>
                </table>
                <button
                  onClick={() =>
                    void run(async () => {
                      await host!.flush();
                      download(
                        JSON.stringify(
                          await api.get(base + "/recipe"),
                          null,
                          2,
                        ),
                        "经纬知图_复现记录.json",
                      );
                    })
                  }
                >
                  下载实际工程与参数记录
                </button>
              </>
            )}
            {dialog === "versions" && (
              <>
                <VersionComparison base={base} versions={versions.map(v => ({ id: v.id, name: v.name, revision: v.revision }))} />
                <div className="wb-actions">
                  <input
                    aria-label="版本名称"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    placeholder="例如：投稿前定稿"
                  />
                  <button className="primary" onClick={() => void run(version)}>
                    保留当前版本
                  </button>
                </div>
                <p className="wb-muted">
                  恢复前自动保留当前版本；历史快照不会被覆盖。工程包含当时的地图与对话。
                </p>
                {versions.map((v) => (
                  <div className="wb-version" key={v.id}>
                    <div>
                      <b>{v.name}</b>
                      <small>
                        {new Date(v.created_at).toLocaleString()} · 工程{" "}
                        {v.revision}
                      </small>
                    </div>
                    <button
                      onClick={() =>
                        void run(async () => {
                          await version();
                          const r = await api.get<Native>(
                            base + `/versions/${v.id}`,
                          );
                          await host!.importProject(r.text);
                          await persist({ ...settingDefault, ...r.workbench });
                          await host!.workbench({
                            focus: (r.workbench?.mode || "focus") === "focus",
                          });
                          setDialog("");
                          setNotice("版本已恢复，恢复前的工程也已保存为新版本");
                        })
                      }
                    >
                      恢复此版
                    </button>
                    <button
                      onClick={() =>
                        void run(async () => {
                          const r = await api.get<Native>(
                            base + `/versions/${v.id}`,
                          );
                          download(r.text, `${v.name}.rgis`);
                        })
                      }
                    >
                      下载工程
                    </button>
                  </div>
                ))}
                {!versions.length && (
                  <p>尚未保留命名版本，工程仍会自动保存。</p>
                )}
                <div className="wb-actions">
                  <button
                    onClick={() =>
                      void run(async () => {
                        await host!.flush();
                        download(
                          JSON.stringify(
                            await api.get(base + "/recipe"),
                            null,
                            2,
                          ),
                          "经纬知图_复现记录.json",
                        );
                      })
                    }
                  >
                    下载复现记录
                  </button>
                  <button
                    onClick={() => {
                      setDialog("");
                      onExports();
                    }}
                  >
                    查看导出记录
                  </button>
                </div>
              </>
            )}
            {dialog === "export" && (
              <>
                <div className="wb-actions"><button onClick={() => { setDialog(""); onExports(); }}>查看已导出的文件</button></div>
                <div className="wb-two">
                  <label>
                    文件名
                    <input
                      value={filename}
                      onChange={(e) => setFilename(e.target.value)}
                    />
                  </label>
                  <label>
                    格式
                    <select
                      aria-label="格式"
                      value={format}
                      onChange={(e) => setFormat(e.target.value)}
                    >
                      <option value="png">PNG</option>
                      {layoutIndex != null && (
                        <>
                          <option value="pdf">PDF · 可打印文档</option>
                          <option value="svg">SVG · 矢量图稿</option>
                        </>
                      )}
                    </select>
                  </label>
                  <label>
                    分辨率
                    <select
                      aria-label="分辨率"
                      value={prefs.dpi}
                      onChange={(e) =>
                        setPrefs({ ...prefs, dpi: Number(e.target.value) })
                      }
                    >
                      {[150, 300, 600].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <h3>导出前检查</h3>
                <table>
                  <tbody>
                    <tr>
                      <th>布局元素边界</th>
                      <td>
                        {inspect
                          ? elements.some((e) => e.outsidePage)
                            ? "存在越界，请检查"
                            : "当前元素均在页内"
                          : "无布局，导出当前地图"}
                      </td>
                    </tr>
                    <tr>
                      <th>版面 / 遮挡</th>
                      <td>
                        {inspect?.warnings
                          ?.map((w: Native) => `${w.code} · 元素 ${w.element}`)
                          .join("；") || "需目视检查"}
                      </td>
                    </tr>
                    <tr>
                      <th>单位与来源</th>
                      <td>
                        {unit ? "已声明单位；来源需核对" : "尚未声明指标单位"}
                      </td>
                    </tr>
                    <tr>
                      <th>空间事实 / 拓扑</th>
                      <td>以实际工具核验记录为准，本面板未执行完整科学 QA</td>
                    </tr>
                  </tbody>
                </table>
                <button
                  className="primary"
                  disabled={working}
                  onClick={() => void run(exportNow)}
                >
                  导出并保留版本
                </button>
                {exported && (
                  <p>
                    <a href={exported.url + "?download=true"}>
                      下载刚生成的文件
                    </a>
                  </p>
                )}
              </>
            )}
            {dialog === "summary" && (
              <>
                <p>
                  选择同一工程中的一段或多段对话。总结不会重新执行旧任务；提炼的
                  Skill 先作为草稿供你编辑。
                </p>
                <label>
                  总结范围
                  <select
                    aria-label="总结范围"
                    value={summaryRange}
                    onChange={(e) => setSummaryRange(e.target.value)}
                  >
                    <option value="sessions">所选会话的全部消息</option>
                    <option value="turn">所选会话的最后一轮问答</option>
                  </select>
                </label>
                {[{ id: -1, title: "当前对话" }, ...history].map((h) => (
                  <label className="wb-check" key={h.id}>
                    <input
                      type="checkbox"
                      checked={chosenChats.includes(h.id)}
                      onChange={(e) =>
                        setChosenChats(
                          e.target.checked
                            ? [...chosenChats, h.id]
                            : chosenChats.filter((x) => x !== h.id),
                        )
                      }
                    />
                    {h.title}
                  </label>
                ))}
                <div className="wb-actions">
                  <button
                    className="primary"
                    disabled={!chosenChats.length || working}
                    onClick={() => void run(() => summarize(false))}
                  >
                    总结所选对话
                  </button>
                  <button
                    disabled={!chosenChats.length || working}
                    onClick={() => void run(() => summarize(true))}
                  >
                    提炼为 Skill 草稿
                  </button>
                </div>
                {summary && (
                  <div className="wb-summary">
                    <AssistantMarkdown text={summary} />
                  </div>
                )}
              </>
            )}
            {dialog === "series" && (
              <>
                <p>
                  选择真实图稿；使用当前分级字段和已声明单位。需要统一断点时，各图必须具备同名数值字段与相同单位。
                </p>
                {(native?.layouts || []).map((l: Native, i: number) => (
                  <label className="wb-check" key={i}>
                    <input
                      type="checkbox"
                      checked={targets.includes(i)}
                      onChange={(e) =>
                        setTargets(
                          e.target.checked
                            ? [...targets, i]
                            : targets.filter((v) => v !== i),
                        )
                      }
                    />
                    {l.name}
                  </label>
                ))}
                <label>
                  共同断点的来源
                  <select
                    value={breakMode}
                    onChange={(e) => setBreakMode(e.target.value)}
                  >
                    <option value="current">
                      沿用当前图稿（超出范围时拒绝应用）
                    </option>
                    <option value="pooled">
                      按所选数据全部源记录的合并范围重新等距分级
                    </option>
                  </select>
                </label>
                {targets.map((i) => {
                  const frame = native?.layouts[i]?.elements.find(
                    (e: Native) => e.kind.MapFrame,
                  )?.kind.MapFrame;
                  const m = native?.maps.find(
                    (v: Native) => v.name === frame?.map,
                  );
                  const candidates =
                    m?.layers.filter((l: Native) =>
                      l.fields.some(
                        (f: Native) =>
                          f.name === layer?.renderer?.Graduated?.field,
                      ),
                    ) || [];
                  return (
                    <label key={i}>
                      {native?.layouts[i]?.name} · 指标图层
                      <select
                        value={
                          bindings[i] ||
                          (candidates.length === 1
                            ? String(candidates[0].id)
                            : "")
                        }
                        onChange={(e) =>
                          setBindings({ ...bindings, [i]: e.target.value })
                        }
                      >
                        <option value="">明确选择指标图层</option>
                        {candidates.map((l: Native) => (
                          <option key={l.id} value={l.id}>
                            {l.name} ·{" "}
                            {settings.units[`${m.index}:${l.id}`] ||
                              "未声明单位"}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
                {Object.entries({
                  breaks: "分级断点一致",
                  palette: "色带与图例一致",
                  extent: "范围与比例尺一致",
                  layout: "版式与字号一致",
                }).map(([id, label]) => (
                  <label className="wb-check" key={id}>
                    <input
                      type="checkbox"
                      checked={seriesOptions[id as keyof typeof seriesOptions]}
                      onChange={(e) =>
                        setSeriesOptions({
                          ...seriesOptions,
                          [id]: e.target.checked,
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
                <button
                  className="primary"
                  disabled={targets.length < 2 || working}
                  onClick={() => void run(() => applySeries())}
                >
                  应用到 {targets.length} 幅图
                </button>
                <p className="wb-muted">
                  不足两幅时，可先在完整 GIS
                  创建地图与布局；不会把同一数据伪装成不同年份。
                </p>
              </>
            )}
            {dialog === "replace" && (
              <>
                <p>
                  先将新数据添加到工程，再映射指标。原图层保留；确认后隐藏原层、启用新层并沿用分级。
                </p>
                <button
                  onClick={() => {
                    setDialog("");
                    onMaterials();
                  }}
                >
                  添加新数据
                </button>
                <label>
                  替换为
                  <select
                    aria-label="替换为"
                    value={replacement}
                    onChange={(e) => {
                      setReplacement(e.target.value);
                      setMapped("");
                    }}
                  >
                    <option value="">选择当前地图中的新图层</option>
                    {layers
                      .filter((l) => l.id !== layer?.id)
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  对应数值字段
                  <select
                    aria-label="对应数值字段"
                    value={mapped}
                    onChange={(e) => setMapped(e.target.value)}
                  >
                    <option value="">选择字段</option>
                    {layers
                      .find((l) => String(l.id) === replacement)
                      ?.fields.filter((f: Native) =>
                        ["Double", "Int", "Integer", "Float", "Long"].includes(
                          f.ty,
                        ),
                      )
                      .map((f: Native) => (
                        <option key={f.name}>{f.name}</option>
                      ))}
                  </select>
                </label>
                <div className="wb-two">
                  <label>
                    原指标单位
                    <input readOnly value={unit} />
                  </label>
                  <label>
                    新字段单位
                    <input
                      value={sourceUnit}
                      onChange={(e) => setSourceUnit(e.target.value)}
                    />
                  </label>
                </div>
                {sourceUnit !== unit && (
                  <label className="wb-check">
                    <input
                      type="checkbox"
                      checked={conversion}
                      onChange={(e) => setConversion(e.target.checked)}
                    />
                    明确转换 m² → km²，另建派生字段，保留原字段
                  </label>
                )}
                <button
                  className="primary"
                  disabled={!replacement || !mapped || working}
                  onClick={() => void run(replaceData)}
                >
                  确认映射并替换
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
  async function applySeries() {
    if (!host || !layer || layoutIndex == null)
      throw Error("请打开基准图稿并选择指标图层");
    if (!Object.values(seriesOptions).some(Boolean))
      throw Error("至少选择一项一致性规则");
    const g = layer.renderer?.Graduated;
    if ((seriesOptions.breaks || seriesOptions.palette) && (!g || !unit))
      throw Error("请先应用真实分级并声明指标单位");
    const baseline = native!.layouts[layoutIndex],
      frame = baseline.elements.find((e: Native) => e.kind.MapFrame)?.kind
        .MapFrame;
    if (!frame) throw Error("基准图稿缺少地图框");
    const plans = targets.map((index) => {
      const target = native!.layouts[index],
        f = target.elements.find((e: Native) => e.kind.MapFrame)?.kind.MapFrame,
        m = native!.maps.find((m: Native) => m.name === f?.map);
      if (!m) throw Error(`${target.name} 缺少有效地图框`);
      if (
        seriesOptions.extent &&
        JSON.stringify(m.projection) !== JSON.stringify(map.projection)
      )
        throw Error(
          `${target.name} 的显示投影与基准不同，请先在完整 GIS 统一投影`,
        );
      const candidates = m.layers.filter((l: Native) =>
        l.fields.some((f: Native) => f.name === g?.field),
      );
      const l = bindings[index]
        ? candidates.find((l: Native) => String(l.id) === bindings[index])
        : candidates.length === 1
          ? candidates[0]
          : null;
      if (seriesOptions.breaks || seriesOptions.palette) {
        if (!l) throw Error(`${target.name} 请明确选择对应指标图层`);
        if (settings.units[`${m.index}:${l.id}`] !== unit)
          throw Error(`${target.name} 的单位尚未声明或与基准不一致`);
        if (
          !seriesOptions.breaks &&
          (!l.renderer?.Graduated ||
            l.renderer.Graduated.breaks.length !== g.breaks.length)
        )
          throw Error(
            "只统一色带时，各图现有类别数必须相同；也可以勾选统一断点",
          );
      }
      return { index, target, m, l };
    });
    let bounds: number[] = g?.breaks || [],
      lo = g?.min;
    if (seriesOptions.breaks && breakMode === "pooled") {
      const project = JSON.parse((await host.snapshot()).text);
      let min = Infinity,
        max = -Infinity;
      for (const p of plans)
        for (const v of finiteValues(project, p.m.index, p.l.id, g.field)) {
          min = Math.min(min, v);
          max = Math.max(max, v);
        }
      if (!(max > min)) throw Error("所有有效值相同，不能进行多级比较");
      lo = min;
      bounds = Array.from({ length: g.classes }, (_, i) =>
        i === g.classes - 1 ? max : min + ((max - min) * (i + 1)) / g.classes,
      );
    }
    await transaction(async () => {
      for (const p of plans) {
        if (seriesOptions.breaks || seriesOptions.palette) {
          await host.command("map.activate", { name: p.m.name });
          if (seriesOptions.breaks)
            await host.command("layer.symbology", {
              layer: p.l.id,
              type: "graduated",
              field: g.field,
              method: "manual",
              breaks: bounds,
              fixedRange: [lo, bounds.at(-1)],
              ramp: seriesOptions.palette
                ? g.ramp?.Matplotlib || "Blues"
                : p.l.renderer?.Graduated?.ramp?.Matplotlib || "Blues",
            });
          if (seriesOptions.palette) await copyColors(host, p.l.id, g.symbols);
        }
        if (seriesOptions.layout)
          await host.command("layout.page", {
            layout: p.index,
            width: baseline.width,
            height: baseline.height,
          });
        const read = await host.command(
          "layout.inspect",
          { layout: p.index },
          true,
        );
        const edits: Native[] = seriesOptions.layout
          ? visualEdits(elements, read.elements)
          : [];
        if (seriesOptions.extent)
          for (const e of read.elements.filter(
            (e: Native) => e.type === "mapFrame",
          )) {
            const found = edits.find((x) => x.element === e.element);
            const set = {
              center: [frame.center.x, frame.center.y],
              scale: frame.scale,
            };
            if (found) Object.assign(found.set, set);
            else edits.push({ element: e.element, set });
          }
        if (edits.length)
          await host.command("layout.edit", {
            layout: p.index,
            expected: read.expected,
            edits,
          });
      }
      await host.command("map.activate", {
        name: native!.maps[native!.active_map].name,
      });
      await host.command("layout.activate", { layout: layoutIndex });
    });
    await persist({
      ...settingsRef.current,
      series: {
        layouts: targets,
        options: seriesOptions,
        field: g?.field,
        unit,
        breaks: bounds,
        minimum: lo,
        source: breakMode,
        bindings,
      },
    });
    setNotice("已统一所选图稿；各图标题与源数据保留，可切换图稿检查。");
    setDialog("");
  }
  async function replaceData() {
    if (!host || !layer) throw Error("请选择原图层");
    const g = layer.renderer?.Graduated;
    if (!g) throw Error("当前图层没有可复用的分级配置");
    if (!unit || !sourceUnit) throw Error("请明确原指标与新字段单位");
    let field = mapped;
    await transaction(async () => {
      await host.command("map.activate", { name: map.name });
      if (unit !== sourceUnit) {
        if (
          !conversion ||
          !["m²", "m2"].includes(sourceUnit) ||
          !["km²", "km2"].includes(unit)
        )
          throw Error(
            "仅在明确 m² → km² 时支持此转换；其他单位请先在完整 GIS 转换",
          );
        field = mapped.replace(/[^\p{L}\p{N}_]/gu, "_").slice(0, 55) + "_km2";
        if (
          layers
            .find((l) => String(l.id) === replacement)
            ?.fields.some((f: Native) => f.name === field)
        )
          throw Error(
            `派生字段 ${field} 已存在，请先选择已有换算字段或重命名，避免覆盖`,
          );
        await host.command("edit.addField", {
          layer: Number(replacement),
          name: field,
          type: "double",
        });
        await host.command("edit.calculateField", {
          layer: Number(replacement),
          field,
          expression: `"${mapped.replaceAll('"', '""')}" / 1000000`,
          scope: "all",
        });
      }
      await host.command("layer.symbology", {
        layer: Number(replacement),
        type: "graduated",
        field,
        classes: g.classes,
        method: "manual",
        breaks: g.breaks,
        fixedRange: [g.min, g.breaks.at(-1)],
        ramp: g.ramp?.Matplotlib || "Blues",
      });
      await copyColors(host, Number(replacement), g.symbols);
      await host.command("layer.visibility", {
        layer: layer.id,
        visible: false,
      });
      await host.command("layer.visibility", {
        layer: Number(replacement),
        visible: true,
      });
    });
    await persist({
      ...settingsRef.current,
      units: {
        ...settingsRef.current.units,
        [`${map?.index}:${replacement}`]: unit,
      },
    });
    setLayerId(Number(replacement));
    setNotice("已启用新图层并沿用分级，原图层和字段保留。");
    setDialog("");
  }
}
