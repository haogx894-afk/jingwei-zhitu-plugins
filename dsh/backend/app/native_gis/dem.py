"""Bounded, offline DEM assembly. Network I/O belongs to the approved DSH transfer."""

import base64
import hashlib
import math
from contextlib import ExitStack
from typing import Annotated

import numpy as np
import rasterio
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator
from rasterio.features import geometry_mask
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform, transform_bounds

MAX_FILE = 64 * 1024 * 1024
MAX_TOTAL = 192 * 1024 * 1024
MAX_PIXELS = 2_000_000
NODATA = -9999.0


class DEMRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    urls: list[HttpUrl] = Field(min_length=1, max_length=4)
    bbox: tuple[float, float, float, float]
    resolution: Annotated[float, Field(ge=10, le=1000)]
    name: str = Field(default="DEM", min_length=1, max_length=100)

    @model_validator(mode="after")
    def bounds(self):
        w, s, e, n = self.bbox
        if not (-180 <= w < e <= 180 and -80 < s < n < 84 and e - w <= 6 and n - s <= 6):
            raise ValueError("DEM 范围需为非跨日期线、UTM 有效纬度内且宽高不超过 6° 的经纬度框")
        if s < 0 < n or int((w + 180) / 6) != int((e + 180 - 1e-10) / 6):
            raise ValueError("DEM 范围需位于同一 UTM 分区和半球，请缩小范围")
        if len(set(map(str, self.urls))) != len(self.urls):
            raise ValueError("DEM 资产地址不可重复")
        if any(u.username or u.password or u.fragment for u in self.urls):
            raise ValueError("DEM 地址不得包含账号或片段")
        return self


def prepare(spec: DEMRequest, files: list[bytes]) -> dict:
    """Return a real, embedded, metric GeoTIFF; never download or mutate an existing project."""
    if (
        len(files) != len(spec.urls)
        or any(len(b) > MAX_FILE for b in files)
        or sum(map(len, files)) > MAX_TOTAL
    ):
        raise ValueError("DEM 文件数量或大小超过预算（每个 64 MiB、合计 192 MiB）")
    w, s, e, n = spec.bbox
    epsg = (32600 if s >= 0 else 32700) + min(60, int(((w + e) / 2 + 180) / 6) + 1)
    crs = f"EPSG:{epsg}"
    left, bottom, right, top = transform_bounds("EPSG:4326", crs, w, s, e, n, densify_pts=41)
    cell = spec.resolution
    left, bottom = math.floor(left / cell) * cell, math.floor(bottom / cell) * cell
    right, top = math.ceil(right / cell) * cell, math.ceil(top / cell) * cell
    width, height = round((right - left) / cell), round((top - bottom) / cell)
    if width < 3 or height < 3 or width * height > MAX_PIXELS:
        raise ValueError(
            f"DEM 输出超过 {MAX_PIXELS} 像元或小于 3×3；请缩小范围或显式增大 resolution（米）"
        )
    affine = from_origin(left, top, cell, cell)
    # Densify geographic edges before rasterizing the requested area in UTM.
    corners = [(w, s), (e, s), (e, n), (w, n), (w, s)]
    ring = [
        (x + (xx - x) * t / 32, y + (yy - y) * t / 32)
        for (x, y), (xx, yy) in zip(corners, corners[1:], strict=False)
        for t in range(32)
    ]
    xs, ys = transform("EPSG:4326", crs, *zip(*ring, strict=True))
    polygon = {
        "type": "Polygon",
        "coordinates": [[*map(list, zip(xs, ys, strict=True)), [xs[0], ys[0]]]],
    }
    inside = geometry_mask([polygon], (height, width), affine, invert=True)
    result = np.full((height, width), NODATA, dtype="float32")
    sources = []
    # GTiff only, memory-backed filenames and no sidecar probing: supplied bytes cannot
    # turn into a VRT/network fetch or filesystem reader.
    with rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        GDAL_NUM_THREADS="1",
        GDAL_CACHEMAX=64 * 1024 * 1024,
    ):
        for url, data in zip(spec.urls, files, strict=True):
            if data[:4] not in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+"):
                raise ValueError("DEM 资产不是 GeoTIFF")
            with ExitStack() as stack:
                mem = stack.enter_context(MemoryFile(data))
                src = stack.enter_context(mem.open(driver="GTiff"))
                if not src.crs:
                    raise ValueError("DEM 缺少 CRS，不能猜测坐标单位")
                if src.count != 1 or src.width * src.height > 64_000_000:
                    raise ValueError("DEM 必须是预算内的单波段高程栅格")
                if src.scales != (1.0,) or src.offsets != (0.0,):
                    raise ValueError("DEM 含非默认 scale/offset，须先明确高程换算")
                unit = (src.units[0] or "").lower()
                if unit and unit not in ("m", "metre", "meter", "metres", "meters"):
                    raise ValueError("DEM 高程单位不是米，不自动猜测换算")
                warped = np.full_like(result, NODATA)
                reproject(
                    rasterio.band(src, 1),
                    warped,
                    src_transform=src.transform,
                    src_crs=src.crs,
                    src_nodata=src.nodata,
                    dst_transform=affine,
                    dst_crs=crs,
                    dst_nodata=NODATA,
                    resampling=Resampling.bilinear,
                    num_threads=1,
                    warp_mem_limit=64,
                )
                valid = np.isfinite(warped) & (warped != NODATA)
                result[(result == NODATA) & valid] = warped[(result == NODATA) & valid]
                sources.append(
                    {
                        "url": str(url),
                        "sha256": hashlib.sha256(data).hexdigest(),
                        "crs": src.crs.to_string(),
                        "shape": [src.height, src.width],
                        "nodata": src.nodata
                        if src.nodata is None or math.isfinite(src.nodata)
                        else "NaN",
                        "elevation_unit": unit or "m (caller declares DEM elevation in metres)",
                    }
                )
    result[~inside] = NODATA
    valid = inside & np.isfinite(result) & (result != NODATA)
    coverage = int(valid.sum()) / max(1, int(inside.sum()))
    if coverage < 0.99:
        raise ValueError(f"DEM 有效像元覆盖仅 {coverage:.2%}，低于 99%；需补齐相交资产或缩小范围")
    with MemoryFile() as mem:
        with mem.open(
            driver="GTiff",
            width=width,
            height=height,
            count=1,
            dtype="float32",
            crs=crs,
            transform=affine,
            nodata=NODATA,
            compress="deflate",
            predictor=3,
        ) as dst:
            dst.write(result, 1)
            dst.set_band_description(1, "Elevation (m)")
            dst.set_band_unit(1, "m")
        output = mem.read()
    return {
        "data": base64.b64encode(output).decode(),
        "metadata": {
            "sources": sources,
            "requested_bbox": list(spec.bbox),
            "crs": crs,
            "resolution_m": cell,
            "shape": [height, width],
            "elevation_unit": "m",
            "resampling": "bilinear",
            "nodata": NODATA,
            "valid_pixels": int(valid.sum()),
            "coverage_fraction": coverage,
            "min": float(result[valid].min()),
            "max": float(result[valid].max()),
            "sha256": hashlib.sha256(output).hexdigest(),
            "scientific_qa": "not_implied",
            "limitations": [
                "按指定分辨率重投影，不提高源 DEM 精度；Copernicus DEM 是 DSM，包含地物表面",
                "NoData 邻域和外边缘的坡度仅为算法边界近似；未做垂直基准校正或水文分析",
            ],
        },
    }
