"""Read-only, bounded comparisons of saved RustGIS snapshots.

Inspired by GeoLibre v3.9.0's identity-based project-diff organization. The
RustGIS adapter and exact-number representation are implemented here; no GIS
operation, model call or source fetch is performed.
"""

import hashlib
import json
from decimal import Decimal, DecimalException

from fastapi import HTTPException

from app.native_gis.projects import MAX_PROJECT_BYTES

MAX_BYTES = MAX_PROJECT_BYTES
MAX_CHANGES = 200
MISSING = object()
ALGORITHM = "rustgis-snapshot-diff/1"


def parse_snapshot(snapshot):
    text = snapshot["text"]
    data = text.encode()
    if len(data) > MAX_BYTES:
        raise HTTPException(
            413, f"比较的每份工程不得超过 {MAX_BYTES // 1024 // 1024} MiB；已保存工程未改变"
        )
    digest = hashlib.sha256(data).hexdigest()
    if snapshot.get("sha256") != digest:
        raise HTTPException(409, "快照校验标识不一致，未生成差异说明")

    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result

    try:
        value = json.loads(
            text,
            parse_float=Decimal,
            object_pairs_hook=unique_object,
            parse_constant=lambda _: (_ for _ in ()).throw(ValueError()),
        )
        if not isinstance(value, dict) or not isinstance(value.get("maps"), list):
            raise ValueError()
    except (ValueError, RecursionError, DecimalException):
        raise HTTPException(422, "快照格式损坏，未生成差异说明") from None
    identity = {
        k: snapshot.get(k) for k in ("workspace", "version_id", "revision", "sha256", "name")
    }
    return value, identity


def equal(a, b):
    if type(a) is not type(b):
        if (
            isinstance(a, (int, Decimal))
            and not isinstance(a, bool)
            and isinstance(b, (int, Decimal))
            and not isinstance(b, bool)
        ):
            return a == b
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(equal(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(equal(x, y) for x, y in zip(a, b, strict=True))
    return a == b


def preview(value):
    if value is MISSING:
        return {"type": "missing", "value": "未设置"}
    if value is None:
        return {"type": "null", "value": "null"}
    if isinstance(value, bool):
        return {"type": "boolean", "value": str(value).lower()}
    if isinstance(value, (Decimal, int)):
        return {"type": "number", "value": str(value)}
    if isinstance(value, str):
        return {"type": "string", "value": value[:300], "truncated": len(value) > 300}
    return {"type": "array" if isinstance(value, list) else "object", "value": f"{len(value)} 项"}


def compare_snapshots(before, after):
    """Public pure module interface. Returns endpoint changes, never an action history."""
    a, left = parse_snapshot(before)
    b, right = parse_snapshot(after)
    if left["workspace"] != right["workspace"]:
        raise HTTPException(422, "只能比较同一工程的版本")
    rows, unknown = [], []
    labels = {}
    total = 0

    def unresolved(path, reason):
        if len(unknown) < 100:
            unknown.append({"path": path, "reason": reason})

    def add(path, old, new, group, unit=None):
        nonlocal total
        total += 1
        if len(rows) < MAX_CHANGES:
            prefix = next(
                (
                    p
                    for p in sorted(labels, key=len, reverse=True)
                    if path == p or path.startswith(p + "/")
                ),
                "",
            )
            names = {
                "x": "横向位置",
                "y": "纵向位置",
                "w": "宽度",
                "h": "高度",
                "width": "宽度",
                "height": "高度",
                "title_size": "标题字号",
                "label_size": "标签字号",
                "size": "字号",
                "name": "名称",
                "title": "标题",
                "visible": "显隐",
                "opacity": "透明度",
                "breaks": "分级阈值",
                "field": "字段",
                "ramp": "色带",
                "projection": "投影",
                "order": "排列顺序",
                "features": "内嵌记录内容",
            }
            key = path.rsplit("/", 1)[-1]
            label = labels.get(prefix, group) + (
                " · " + names.get(key, key) if path != prefix else ""
            )
            rows.append(
                {
                    "path": path,
                    "label": label,
                    "group": group,
                    "before": preview(old),
                    "after": preview(new),
                    "unit": unit,
                }
            )

    def walk(old, new, path, group, depth=0):
        if equal(old, new):
            return
        if depth > 40:
            add(path, old, new, group)
            unresolved(path, "嵌套过深，未展开")
            return
        if isinstance(old, dict) and isinstance(new, dict):
            for k in sorted(old.keys() | new.keys()):
                escaped = k.replace("~", "~0").replace("/", "~1")
                walk(
                    old.get(k, MISSING), new.get(k, MISSING), f"{path}/{escaped}", group, depth + 1
                )
        elif (
            isinstance(old, list)
            and isinstance(new, list)
            and len(old) == len(new)
            and len(old) <= 64
        ):
            for i, (x, y) in enumerate(zip(old, new, strict=True)):
                walk(x, y, f"{path}/{i}", group, depth + 1)
        else:
            key = path.rsplit("/", 1)[-1]
            unit = None
            if group == "布局":
                if (
                    key in {"x", "y", "w", "h"}
                    or key in {"width", "height"}
                    and "/elements/" not in path
                ):
                    unit = "mm"
                elif key in {"size", "title_size", "label_size", "widthPt"}:
                    unit = "pt"
            add(path, old, new, group, unit)

    def index(items, key):
        if not isinstance(items, list):
            return None
        out = {}
        for item in items:
            if not isinstance(item, dict):
                return None
            ident = item.get(key)
            if (
                not isinstance(ident, (str, int))
                or isinstance(ident, bool)
                or ident == ""
                or ident in out
            ):
                return None
            out[ident] = item
        return out

    def collection(old, new, path, group, key, visit):
        if equal(old, new):
            return
        oi, ni = index(old, key), index(new, key)
        if oi is None or ni is None:
            if not equal(old, new):
                add(path, old, new, group)
            unresolved(path, "缺少或重复持久身份，不能可靠配对；未按名称或位置猜测")
            return
        for ident in sorted(oi.keys() | ni.keys(), key=str):
            child = f"{path}/{str(ident).replace('~', '~0').replace('/', '~1')}"
            item = ni.get(ident, oi.get(ident))
            parent = next(
                (p for p in sorted(labels, key=len, reverse=True) if path.startswith(p + "/")),
                "",
            )
            kind = group
            if path.endswith("/elements") and isinstance(item.get("kind"), dict):
                kind = {
                    "Legend": "图例",
                    "Text": "文字",
                    "MapFrame": "地图框",
                    "ScaleBar": "比例尺",
                    "NorthArrow": "指北针",
                }.get(next(iter(item["kind"]), ""), "布局元素")
            labels[child] = (
                (labels[parent] + " / " if parent else "")
                + f"{kind}「{str(item.get('name', ident))[:120]}」"
                + (f" #{ident}" if key == "id" else "")
            )
            if ident not in oi or ident not in ni:
                add(child, oi.get(ident, MISSING), ni.get(ident, MISSING), group)
            else:
                visit(oi[ident], ni[ident], child)
        common = oi.keys() & ni.keys()
        old_order = [x[key] for x in old if x[key] in common]
        new_order = [x[key] for x in new if x[key] in common]
        if old_order != new_order:
            add(path + "/order", old_order, new_order, group)

    def fields(old, new, path, group, skip=()):
        walk(
            {k: v for k, v in old.items() if k not in skip},
            {k: v for k, v in new.items() if k not in skip},
            path,
            group,
        )

    def dataset(old, new, path):
        if not isinstance(old, dict) or not isinstance(new, dict):
            walk(old, new, path, "数据")
            return
        fields(old, new, path, "数据", ("features",))
        x, y = old.get("features", MISSING), new.get("features", MISSING)
        if not equal(x, y):
            add(
                path + "/features",
                f"原记录内容（{len(x) if isinstance(x, list) else '未知'} 条）",
                f"记录内容已变化（{len(y) if isinstance(y, list) else '未知'} 条）",
                "数据",
            )

    def layer(old, new, path):
        fields(old, new, path, "图层", ("dataset", "geometry_rev", "selection"))
        dataset(old.get("dataset", MISSING), new.get("dataset", MISSING), path + "/dataset")

    def map_item(old, new, path):
        fields(old, new, path, "地图", ("layers", "next_layer_id"))
        collection(
            old.get("layers", []), new.get("layers", []), path + "/layers", "图层", "id", layer
        )

    def layout(old, new, path):
        fields(old, new, path, "布局", ("elements", "next_id"))
        collection(
            old.get("elements", []),
            new.get("elements", []),
            path + "/elements",
            "布局",
            "id",
            lambda x, y, p: walk(x, y, p, "布局"),
        )

    try:
        if a.get("format", 1) != 1 or b.get("format", 1) != 1:
            unresolved("/format", "工程格式不在当前解释范围；未生成属性差异")
        else:
            collection(
                a.get("maps", []), b.get("maps", []), "/maps", "地图", "persistent_id", map_item
            )
            collection(
                a.get("layouts", []),
                b.get("layouts", []),
                "/layouts",
                "布局",
                "persistent_id",
                layout,
            )
            collection(a.get("tables", []), b.get("tables", []), "/tables", "数据", "id", dataset)
            walk(a.get("name", MISSING), b.get("name", MISSING), "/name", "工程")
            excluded = {
                "maps",
                "layouts",
                "tables",
                "name",
                "format",
                "active_map",
                "next_table_id",
                "gp_history",
                "assistant",
                "active_layer",
                "active_layout",
            }
            for k in sorted(a.keys() | b.keys()):
                if k in excluded or k.startswith("_host_"):
                    continue
                if not equal(a.get(k, MISSING), b.get(k, MISSING)):
                    walk(a.get(k, MISSING), b.get(k, MISSING), "/" + k, "其他")
                    unresolved("/" + k, "已检出变化，但尚未解释此工程字段的业务含义")
            # Even equal references cannot establish the state of remote data.
            for side, project in (("before", a), ("after", b)):
                for i, m in enumerate(project.get("maps", [])):
                    if m.get("tiles"):
                        unresolved(f"/{side}/maps/{i}/tiles", "仅比较引用；没有重新获取远端底图")
                    for j, item in enumerate(m.get("layers", [])):
                        if item.get("source") or item.get("raster"):
                            unresolved(
                                f"/{side}/maps/{i}/layers/{j}",
                                "外部源/栅格只比较快照中保存的内容；未重新核验外部数据",
                            )
    except (RecursionError, TypeError, AttributeError):
        raise HTTPException(422, "工程结构不符合比较合同，未生成差异说明") from None
    omitted = max(0, total - len(rows))
    coverage = "partial" if unknown or omitted else "complete"
    change = "changed" if total else "unknown" if unknown else "unchanged"
    return {
        "algorithm": ALGORITHM,
        "before": left,
        "after": right,
        "change": change,
        "coverage": coverage,
        "changes": rows,
        "change_count": total,
        "omitted": omitted,
        "unverified": unknown,
        "scientific_qa": "not_implied",
        "scope": (
            "已保存快照的制图内容净变化；排除对话、选区及历史计数，不代表中间执行过程或科学 QA。"
        ),
        "summary": f"检出 {total} 项变化；"
        + ("存在未覆盖内容。" if coverage == "partial" else "已完成声明范围内的比较。"),
    }
