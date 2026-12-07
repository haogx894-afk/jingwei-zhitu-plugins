import type { Host, Native } from "./types";
export const rgba = (v: unknown) =>
  Array.isArray(v)
    ? "#" + v.map((n) => Number(n).toString(16).padStart(2, "0")).join("")
    : undefined;
export function visualEdits(
  source: Native[],
  target: Native[],
  positions = true,
) {
  const occurrences: Record<string, number> = {};
  return target.flatMap((e) => {
    const at = occurrences[e.type] || 0;
    occurrences[e.type] = at + 1;
    const from = source.filter((s) => s.type === e.type)[at];
    if (!from) return [];
    const p = from.properties,
      k = Object.values(p.kind || {})[0] as Native,
      t = p.typography || {},
      set: Native = {};
    if (positions) for (const key of ["x", "y", "w", "h"]) set[key] = p[key];
    if (positions && e.type === "mapFrame") {
      const current = e.properties.kind.MapFrame;
      // Reuse the frame's layout without silently cropping its current geography.
      // If aspect ratios differ, fit the old extent and allow extra margin.
      set.scale =
        current.scale * Math.max(e.properties.w / p.w, e.properties.h / p.h);
    }
    if (e.type === "text") {
      for (const key of ["size", "bold", "italic", "align", "letterSpacing"])
        if (k[key] != null) set[key] = k[key];
      set.color = rgba(k.color);
      set.font = k.font_name || k.font || "Sans";
    }
    for (const [part, prefix] of [
      ["title", "title"],
      ["labels", "label"],
    ]) {
      if (!e.editable.includes(prefix + "Size")) continue;
      const v = t[part] || {};
      if (v.size != null) set[prefix + "Size"] = v.size;
      else if (part === "title") set.titleSize = 12;
      if (v.color) set[prefix + "Color"] = rgba(v.color);
      set[prefix + "Font"] = v.font_name || v.font || "Sans";
      if (v.bold != null) set[prefix + "Bold"] = v.bold;
    }
    return [
      {
        element: e.element,
        set: Object.fromEntries(
          Object.entries(set).filter(([, v]) => v !== undefined),
        ),
      },
    ];
  });
}
export async function copyColors(host: Host, id: number, symbols: Native[]) {
  for (const [index, symbol] of symbols.entries())
    await host.command("layer.classStyle", {
      layer: id,
      index,
      color: rgba(symbol.fill),
      ...(symbol.outline ? { outline: rgba(symbol.outline) } : {}),
    });
}
export function finiteValues(
  project: Native,
  mapIndex: number,
  layerId: number,
  field: string,
) {
  const layer = project.maps[mapIndex]?.layers.find(
    (l: Native) => l.id === layerId,
  );
  const i = layer?.dataset.fields.findIndex((f: Native) => f.name === field);
  if (i == null || i < 0) throw Error("找不到对应数值字段");
  const values = layer.dataset.features.flatMap((f: Native) => {
    let v = f.attrs[i];
    if (v && typeof v === "object") v = Object.values(v)[0];
    return typeof v === "number" && Number.isFinite(v) ? [v] : [];
  }) as number[];
  if (!values.length) throw Error(`${layer.name} 没有可用于分级的数值`);
  return values;
}

/** A Skill style is not a full project snapshot. Only pair elements with proven origin. */
export function styleDifferences(
  saved: Native | null,
  page: Native | undefined,
  elements: Native[],
  renderer: Native | undefined,
  source?: { workspace: string; layout: string },
) {
  const changes: { label: string; before: string; after: string }[] = [];
  const unverified: string[] = [];
  if (!saved) return { changes, unverified };
  const display = (v: unknown): string => {
    const text = v === undefined ? "未设置" : v === null ? "null" : typeof v === "string" ? v : JSON.stringify(v);
    return text.length > 300 ? text.slice(0, 300) + "…（预览已截断）" : text;
  };
  const equal = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
    return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(k => Object.hasOwn(right, k) && equal(left[k], right[k]));
  };
  const unsafe = (v: unknown): boolean => typeof v === "number" ? !Number.isFinite(v) || Number.isInteger(v) && !Number.isSafeInteger(v)
    : !!v && typeof v === "object" && Object.values(v).some(unsafe);
  const compare = (label: string, a: unknown, b: unknown) => {
    if (unsafe(a) || unsafe(b)) {
      unverified.push(`${label} 含不能可靠比较的数值；请使用已保存版本比较`);
      return;
    }
    if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
      const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) compare(`${label} / ${key}`, left[key], right[key]);
    } else if (!equal(a, b)) {
      if (changes.length < 200) changes.push({ label, before: display(a), after: display(b) });
      else if (!unverified.includes("变化超过 200 项，未展示全部详情；请使用已保存版本比较")) unverified.push("变化超过 200 项，未展示全部详情；请使用已保存版本比较");
    }
  };
  compare("纸张宽 · mm", saved.page?.width, page?.width);
  compare("纸张高 · mm", saved.page?.height, page?.height);
  compare("图层渲染样式（仅参数）", saved.renderer, renderer);
  const hasOrigin = source?.workspace && source.layout && saved.source?.workspace === source.workspace && saved.source?.layout === source.layout;
  const index = (items: Native[]) => {
    const map = new Map<string | number, Native>();
    for (const e of items) {
      if (!(typeof e.element === "string" && e.element.length || typeof e.element === "number" && Number.isSafeInteger(e.element)) || map.has(e.element)) return null;
      map.set(e.element, e);
    }
    return map;
  };
  const left = index(saved.elements || []), right = index(elements);
  if (!hasOrigin || !left || !right) {
    unverified.push("样式缺少可匹配的来源/元素身份，或来自其他工程、布局；未按类型顺序猜配。只比较纸张与渲染参数，完整变化请用“版本与复现”。");
    return { changes, unverified };
  }
  const names: Record<string, string> = { legend: "图例", text: "文字", scaleBar: "比例尺", northArrow: "指北针", mapFrame: "地图框" };
  for (const id of new Set([...left.keys(), ...right.keys()])) {
    const a = left.get(id), b = right.get(id);
    const label = `${names[(b || a)!.type] || (b || a)!.type} #${id}`;
    if (!a || !b) { compare(label, a, b); continue; }
    compare(`${label} / 类型`, a.type, b.type);
    const positionKeys = new Set(["x", "y", "w", "h"]);
    for (const key of new Set([...Object.keys(a.properties || {}), ...Object.keys(b.properties || {})])) {
      compare(`${label} / ${key}${positionKeys.has(key) ? " · mm" : ""}`, a.properties?.[key], b.properties?.[key]);
    }
  }
  const common = new Set([...left.keys()].filter(k => right.has(k)));
  compare("布局元素排列顺序", [...left.keys()].filter(k => common.has(k)), [...right.keys()].filter(k => common.has(k)));
  return { changes, unverified };
}
