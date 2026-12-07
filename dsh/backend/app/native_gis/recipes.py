"""Versioned, bounded scientific recipes. No network, model or external GIS runner."""

import base64
import binascii
import hashlib
import json
from contextlib import contextmanager
from typing import Literal

import numpy as np
import rasterio
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from rasterio.io import MemoryFile

ID = "terrain.slope/1"
MAX_PIXELS = 2_000_000
MAX_BYTES = 64 * 1024 * 1024
LIMITATIONS = [
    "像元核对只验证完整 3×3 有效邻域的 Horn 数学一致性，不证明原始高程精度或方法适合研究问题。",
    "外边缘及 NoData 邻域使用引擎边界近似，单独计数，不纳入内部像元通过结论。",
    "高程单位由调用方声明并与可用文件元数据核对；没有垂直基准校正，不是水文模型。",
    "等距分级只用于显示，不代表危险等级或学科阈值；处理像元大小不提高源数据精度。",
]


class SlopeParameters(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    layer: str = Field(min_length=1, max_length=100)
    name: str = Field(default="坡度（度）", min_length=1, max_length=100)
    elevation_unit: Literal["m"]
    classes: int = Field(default=5, ge=2, le=9)
    source_note: str = Field(default="", max_length=1000)


def catalog():
    return {
        "id": ID,
        "title": "米制 DEM 坡度与等距设色",
        "parameters": SlopeParameters.model_json_schema(),
        "requirements": [
            "当前地图中唯一命名、已嵌入工程的单波段 GeoTIFF",
            "米制投影、无旋转、北向上网格；高程为米",
            "最多 200 万像元，至少一个完整 3×3 有效邻域；目标图层名称尚不存在",
        ],
        "limitations": LIMITATIONS,
        "network": False,
        "scientific_qa": "not_implied",
    }


def fail(message):
    raise HTTPException(422, message)


def parameters(value):
    try:
        spec = SlopeParameters.model_validate(value)
    except ValidationError as e:
        fail(
            "配方参数无效："
            + "; ".join(".".join(map(str, x["loc"])) + ": " + x["msg"] for x in e.errors())
        )
    if not spec.layer.strip() or not spec.name.strip():
        fail("输入及输出图层名称不可为空白")
    return spec


def project(text):
    from app.native_gis.projects import validate

    validate(text)

    def unique(pairs):
        obj = {}
        for key, value in pairs:
            if key in obj:
                fail("工程含重复 JSON 属性，不能执行科研配方")
            obj[key] = value
        return obj

    return json.loads(text, object_pairs_hook=unique)


def layer(document, name):
    layers = document["maps"][document["active_map"]]["layers"]
    if any(not isinstance(item, dict) for item in layers):
        fail("当前地图含无效图层记录，不能执行科研配方")
    found = [x for x in layers if x.get("name") == name]
    if len(found) != 1:
        fail("当前地图必须恰有一个名为「" + name + "」的图层；缺失或同名歧义不能猜测")
    return found[0]


def embedded(item):
    data = (item.get("raster") or {}).get("embedded")
    if not isinstance(data, str) or not data or len(data) > 4 * ((MAX_BYTES + 2) // 3):
        fail("配方只接受已嵌入工程且不超过 64 MiB 的 GeoTIFF，不读取外部文件或 URL")
    try:
        raw = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error):
        fail("嵌入栅格字节无效")
    if len(raw) > MAX_BYTES:
        fail("嵌入栅格超过字节预算")
    if raw[:4] not in (b"II*\0", b"MM\0*", b"II+\0", b"MM\0+"):
        fail("嵌入文件不是 GeoTIFF")
    return raw


@contextmanager
def raster(raw):
    try:
        with (
            rasterio.Env(
                GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
                GDAL_NUM_THREADS="1",
                GDAL_CACHEMAX=64 * 1024 * 1024,
            ),
            MemoryFile(raw) as mem,
            mem.open(driver="GTiff") as ds,
        ):
            if ds.count != 1 or ds.width < 3 or ds.height < 3 or ds.width * ds.height > MAX_PIXELS:
                fail("配方需要 3×3 以上、200 万像元以内的单波段 DEM")
            if np.dtype(ds.dtypes[0]).kind not in {"i", "u", "f"}:
                fail("DEM 必须为实数高程，不能将复数数据当高程处理")
            if not ds.crs or not ds.crs.is_projected or ds.crs.linear_units_factor[1] != 1:
                fail("DEM 必须使用米制投影；经纬度或英尺坐标不能直接用于本配方")
            if (
                not all(np.isfinite(value) for value in ds.transform)
                or ds.transform.b != 0
                or ds.transform.d != 0
                or ds.transform.a <= 0
                or ds.transform.e >= 0
            ):
                fail("配方暂只支持无旋转、北向上的 DEM 网格")
            if ds.scales != (1.0,) or ds.offsets != (0.0,):
                fail("DEM 有非默认 scale/offset，需明确转换后再执行")
            data = ds.read(1).astype("float64")
            valid = np.isfinite(data) & (ds.read_masks(1) > 0)
            yield ds, data, valid
    except rasterio.errors.RasterioError:
        fail("GeoTIFF 读取失败，未执行配方")


def info(ds, data, valid, raw):
    values = data[valid]
    return {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "crs": ds.crs.to_string(),
        "shape": [ds.height, ds.width],
        "transform": list(ds.transform)[:6],
        "cell_size_m": [ds.transform.a, -ds.transform.e],
        "valid_pixels": int(valid.sum()),
        "nodata": ds.nodata if ds.nodata is None or np.isfinite(ds.nodata) else "nonfinite",
        "min": float(values.min()) if values.size else None,
        "max": float(values.max()) if values.size else None,
        "mean": float(values.mean()) if values.size else None,
        "std_dev": float(values.std()) if values.size else None,
        "file_band_unit": ds.units[0] or None,
    }


def neighborhood(valid):
    return np.logical_and.reduce(
        [
            valid[y : y + valid.shape[0] - 2, x : x + valid.shape[1] - 2]
            for y in range(3)
            for x in range(3)
        ]
    )


def prepare(text, values):
    spec = parameters(values)
    doc = project(text)
    source = layer(doc, spec.layer)
    if any(x.get("name") == spec.name for x in doc["maps"][doc["active_map"]]["layers"]):
        fail("输出图层名称已存在；请使用新名称，不覆盖已有结果")
    raw = embedded(source)
    with raster(raw) as (ds, data, valid):
        if ds.units[0] and ds.units[0].lower() not in {"m", "metre", "meter", "metres", "meters"}:
            fail("文件高程单位与声明的米不一致")
        count = int(neighborhood(valid).sum())
        if not count:
            fail("没有完整 3×3 有效邻域，无法进行独立坡度核验")
        metadata = info(ds, data, valid, raw)
    steps = [
        {
            "command": "raster.function",
            "params": {
                "layer": spec.layer,
                "function": "slope",
                "band": 1,
                "zFactor": 1,
                "name": spec.name,
            },
        },
        {
            "command": "raster.symbology",
            "params": {
                "layer": spec.name,
                "type": "classify",
                "band": 1,
                "ramp": "YlOrRd",
                "classes": spec.classes,
                "method": "equalInterval",
            },
        },
        {"command": "raster.info", "params": {"layer": spec.name}},
    ]
    definition = {"id": ID, "parameters": spec.model_dump(), "steps": steps}
    return {
        **definition,
        "definition_sha256": hashlib.sha256(
            json.dumps(definition, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest(),
        "input": {
            **metadata,
            "layer": spec.layer,
            "map_id": doc["maps"][doc["active_map"]].get("persistent_id"),
            "layer_id": source.get("id"),
            "elevation_unit_declaration": "m",
            "source_note_declaration": spec.source_note,
        },
        "checkable_interior_pixels": count,
        "limitations": LIMITATIONS,
        "scientific_qa": "not_implied",
    }


def verify(before, after, plan, diff):
    """Independently verify saved candidate bytes, never the browser's claimed QA."""
    spec = parameters(plan["parameters"])
    old, new = project(before), project(after)
    source = embedded(layer(old, spec.layer))
    if embedded(layer(new, spec.layer)) != source:
        fail("源 DEM 被修改，配方候选拒绝提交")
    a = old["maps"][old["active_map"]]
    b = new["maps"][new["active_map"]]
    if new["active_map"] != old["active_map"] or len(b["layers"]) != len(a["layers"]) + 1:
        fail("配方只能新增一个坡度图层")
    if (
        diff["change_count"] != 1
        or diff["omitted"]
        or diff["changes"][0]["before"]["type"] != "missing"
        or "/layers/" not in diff["changes"][0]["path"]
    ):
        fail("配方修改了目标图层之外的工程内容，候选拒绝提交")
    target = layer(new, spec.name)
    output = embedded(target)
    with raster(source) as (src, elevation, valid), raster(output) as (dst, slope, out_valid):
        if (
            src.crs != dst.crs
            or src.transform != dst.transform
            or elevation.shape != slope.shape
            or not np.array_equal(valid, out_valid)
        ):
            fail("坡度输出的 CRS、网格或有效像元掩膜与 DEM 不一致")
        if np.any((slope[out_valid] < 0) | (slope[out_valid] > 90)):
            fail("坡度输出不在 0–90 度范围内")
        z = np.lib.stride_tricks.sliding_window_view(elevation, (3, 3))
        gx = (
            (z[..., 0, 2] + 2 * z[..., 1, 2] + z[..., 2, 2])
            - (z[..., 0, 0] + 2 * z[..., 1, 0] + z[..., 2, 0])
        ) / (8 * src.transform.a)
        gy = (
            (z[..., 0, 0] + 2 * z[..., 0, 1] + z[..., 0, 2])
            - (z[..., 2, 0] + 2 * z[..., 2, 1] + z[..., 2, 2])
        ) / (-8 * src.transform.e)
        expected = np.degrees(np.arctan(np.hypot(gx, gy)))
        checked = neighborhood(valid)
        maximum_error = float(np.abs(slope[1:-1, 1:-1][checked] - expected[checked]).max())
        if not np.isfinite(maximum_error) or maximum_error > 0.001:
            fail(f"坡度独立核对未通过：最大误差 {maximum_error:.6g} 度，容限 0.001 度")
        observed = info(dst, slope, out_valid, output)
        style = target["raster"].get("style", {})
        renderer = style.get("renderer", {}).get("Classify", {})
        lo, hi = observed["min"], observed["max"]
        expected_breaks = (
            [hi]
            if hi == lo
            else [lo + (hi - lo) * i / spec.classes for i in range(1, spec.classes + 1)]
        )
        breaks = renderer.get("breaks", [])
        if (
            renderer.get("band") != 0
            or renderer.get("method") != "EqualInterval"
            or renderer.get("classes") != spec.classes
            or renderer.get("ramp") != {"Matplotlib": "YlOrRd"}
            or len(breaks) != len(expected_breaks)
            or not all(isinstance(x, (int, float)) and np.isfinite(x) for x in breaks)
            or not np.allclose(breaks, expected_breaks, rtol=0, atol=1e-8)
        ):
            fail("坡度分级方法、色带或实际断点与配方不一致")
        if any(
            style.get(k, default) != default
            for k, default in [
                ("brightness", 0),
                ("contrast", 0),
                ("gamma", 1),
                ("dra", False),
                ("rotation", 0),
            ]
        ):
            fail("坡度显示含配方之外的增强或旋转")
        observed["unit"] = "degree"
        observed["classification"] = {
            "method": "equal_interval",
            "requested_classes": spec.classes,
            "actual_classes": len(breaks),
            "upper_bounds_degrees": breaks,
            "counts": np.bincount(
                np.searchsorted(breaks, slope[out_valid], side="left"), minlength=len(breaks)
            ).tolist(),
            "interval_rule": "首类含最小值，其后左开右闭；最后上界为最大值",
            "interpretation": "display_only_not_hazard_classes",
        }
    return {
        "recipe": plan,
        "output": {
            **observed,
            "layer": spec.name,
            "layer_id": target.get("id"),
            "style": target["raster"].get("style"),
        },
        "qa": {
            "status": "passed_with_limits",
            "method": "independent_numpy_horn_interior/1",
            "checked_pixels": int(checked.sum()),
            "boundary_or_nodata_neighbors_not_checked": int(valid.sum() - checked.sum()),
            "maximum_absolute_error_degrees": maximum_error,
            "tolerance_degrees": 0.001,
            "source_bytes_unchanged": True,
            "other_compared_snapshot_content_unchanged": True,
            "comparison_coverage": diff["coverage"],
            "unverified_snapshot_content": diff["unverified"],
        },
        "limitations": LIMITATIONS,
        "scientific_qa": "not_implied",
    }
