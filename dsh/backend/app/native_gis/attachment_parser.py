"""Read-only, bounded GIS inspection. Never executes uploaded scripts or alters a map."""

import csv
import io
import json
import math
import tempfile
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath

import fiona
import rasterio
from PIL import Image
from shapely.geometry import shape

LOCAL = {"txt", "md", "csv", "json", "geojson", "zip", "gpkg", "tif", "tiff"}
REMOTE = {
    "pdf",
    "doc",
    "docx",
    "ppt",
    "pptx",
    "xls",
    "xlsx",
    "png",
    "jpg",
    "jpeg",
    "webp",
    "gif",
    "bmp",
}
MAX_FILE = 20 * 1024 * 1024
MAX_EXPANDED = 100 * 1024 * 1024
MAX_FEATURES = 200_000


class ParseError(ValueError):
    pass


def json_read(data):
    return json.loads(data, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))


def unzip(data, destination):
    """Only paired shapefiles, bounded expanded bytes; never extract arbitrary paths."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = [e for e in archive.infolist() if not e.is_dir()]
        if len(entries) > 256 or sum(e.file_size for e in entries) > MAX_EXPANDED:
            raise ParseError("压缩包解压大小或文件数超过限制")
        seen = set()
        for e in entries:
            p = PurePosixPath(e.filename)
            key = str(p).casefold()
            if (
                p.is_absolute()
                or ".." in p.parts
                or "\\" in e.filename
                or key in seen
                or e.flag_bits & 1
                or (e.external_attr >> 16) & 0o170000 == 0o120000
            ):
                raise ParseError("压缩包包含不安全路径、重复名称、链接或加密文件")
            seen.add(key)
        shapes = [e for e in entries if Path(e.filename).suffix.lower() == ".shp"]
        if not shapes or len(shapes) > 20:
            raise ParseError("ZIP 中需有 1–20 组 Shapefile")
        for e in shapes:
            stem = str(PurePosixPath(e.filename).with_suffix("")).casefold()
            if any(stem + suffix not in seen for suffix in (".shx", ".dbf")):
                raise ParseError("Shapefile 缺少同名 SHX 或 DBF 配套文件")
        written = 0
        for e in entries:
            if Path(e.filename).suffix.lower() not in {".shp", ".shx", ".dbf", ".prj", ".cpg"}:
                continue
            target = Path(destination) / e.filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(e) as source, target.open("wb") as output:
                while chunk := source.read(65536):
                    written += len(chunk)
                    if written > MAX_EXPANDED:
                        raise ParseError("压缩包解压大小超过限制")
                    output.write(chunk)
        return [Path(destination) / e.filename for e in shapes]


def vector(path, driver):
    with Path(path).open("rb") as source:
        header = source.read(100)
    if driver == "ESRI Shapefile" and (len(header) < 100 or header[:4] != b"\x00\x00\x27\x0a"):
        raise ParseError("SHP 文件头无效")
    if driver == "GPKG" and (
        not header.startswith(b"SQLite format 3\x00") or header[68:72] != b"GPKG"
    ):
        raise ParseError("GeoPackage 文件头无效")
    results = []
    for name in fiona.listlayers(path):
        if len(results) >= 20:
            raise ParseError("文件超过 20 个图层，请拆分")
        with fiona.open(path, layer=name, enabled_drivers=[driver]) as layer:
            count, missing, invalid = 0, 0, 0
            geometries = Counter()
            for feature in layer:
                count += 1
                if count > MAX_FEATURES:
                    raise ParseError("单图层超过 20 万要素的附件解析预算，请使用地图添加数据")
                geom = feature.geometry
                if geom is None:
                    missing += 1
                    continue
                g = shape(geom)
                geometries[g.geom_type] += 1
                if g.is_empty:
                    missing += 1
                elif not g.is_valid or not all(math.isfinite(v) for v in g.bounds):
                    invalid += 1
            bounds = list(layer.bounds) if count else None
            if bounds and not all(math.isfinite(v) for v in bounds):
                bounds = None
            results.append(
                {
                    "name": name,
                    "feature_count": count,
                    "fields": list(layer.schema["properties"]),
                    "crs": layer.crs.to_string() or None,
                    "geometry_counts": dict(geometries),
                    "empty_geometry_count": missing,
                    "invalid_geometry_count": invalid,
                    "bounds": bounds,
                }
            )
    return results


def inspect(data, extension):
    warnings = []
    if extension in {"txt", "md", "csv", "json", "geojson"}:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeError as exc:
            raise ParseError("文本须为 UTF-8 编码") from exc
        if not text.strip():
            raise ParseError("文件没有可读取内容")
        if extension in {"txt", "md"}:
            return "text", {"text": text[:6000], "truncated": len(text) > 6000}, warnings
        if extension == "csv":
            csv.field_size_limit(MAX_FILE)
            rows = csv.reader(io.StringIO(text), strict=True)
            header = next(rows, [])
            count, irregular = 0, 0
            for row in rows:
                if not row:
                    continue
                count += 1
                irregular += len(row) != len(header)
            if not header:
                raise ParseError("CSV 缺少表头")
            warnings.append("首行作为表头；生成点图层还需选择坐标字段和源坐标系")
            if irregular:
                warnings.append(f"{irregular} 行列数与表头不同")
            return (
                "table",
                {
                    "text": f"CSV：{count} 行，{len(header)} 列",
                    "fields": header[:100],
                    "row_count": count,
                    "truncated": len(header) > 100,
                },
                warnings,
            )
        obj = json_read(text)
        is_geo = isinstance(obj, dict) and obj.get("type") in {
            "FeatureCollection",
            "Feature",
            "Point",
            "MultiPoint",
            "LineString",
            "MultiLineString",
            "Polygon",
            "MultiPolygon",
            "GeometryCollection",
        }
        if extension == "geojson" and not is_geo:
            raise ParseError("不是有效的 GeoJSON 对象")
        if not is_geo:
            return "text", {"text": text[:6000], "truncated": len(text) > 6000}, warnings
        if obj.get("type") == "FeatureCollection":
            features = obj.get("features")
            if not isinstance(features, list) or any(
                not isinstance(f, dict) or f.get("type") != "Feature" for f in features
            ):
                raise ParseError("GeoJSON features 结构无效")
        extension = "geojson"
    with tempfile.TemporaryDirectory(prefix="jwzt-inspect-") as temp:
        if extension in {"tif", "tiff"}:
            with rasterio.io.MemoryFile(data) as memory, memory.open(driver="GTiff") as raster:
                summary = {
                    "text": "GeoTIFF 元数据检查；未读取全部像元或计算统计",
                    "width": raster.width,
                    "height": raster.height,
                    "bands": raster.count,
                    "crs": raster.crs.to_string() if raster.crs else None,
                    "bounds": list(raster.bounds),
                    "dtypes": list(raster.dtypes),
                    "truncated": False,
                }
                if not all(math.isfinite(v) for v in summary["bounds"]):
                    summary["bounds"] = None
                    warnings.append("栅格范围包含非有限数值，需检查地理参考")
                if not summary["crs"]:
                    warnings.append("缺少源坐标系，不推测 EPSG")
                return "gis", summary, warnings
        if extension == "zip":
            paths = unzip(data, temp)
            layers = [layer for path in paths for layer in vector(path, "ESRI Shapefile")]
        else:
            path = Path(temp) / ("source." + extension)
            path.write_bytes(data)
            layers = vector(path, "GPKG" if extension == "gpkg" else "GeoJSON")
        if not layers:
            raise ParseError("文件中没有可读取的矢量图层")
        for layer in layers:
            if not layer["crs"]:
                warnings.append(f"{layer['name']} 缺少源坐标系，不推测 EPSG")
            if layer["invalid_geometry_count"] or layer["empty_geometry_count"]:
                warnings.append(f"{layer['name']} 有空或无效几何；原件保持不变")
        summary = {
            "text": "已检查字段、坐标系和几何；未导入地图、未计算面积或执行科学 QA",
            "layers": layers,
            "feature_count": sum(v["feature_count"] for v in layers),
            "truncated": False,
        }
        if len(json.dumps(summary, ensure_ascii=False)) > 60000:
            raise ParseError("字段摘要过大，请拆分数据")
        return "gis", summary, warnings


def validate_remote(data, ext):
    if ext in {"png", "jpg", "jpeg", "gif", "webp", "bmp"}:
        with Image.open(io.BytesIO(data)) as image:
            image.verify()
    elif ext == "pdf" and not data.startswith(b"%PDF-"):
        raise ParseError("PDF 文件头无效")
    elif ext in {"docx", "pptx", "xlsx"}:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if "[Content_Types].xml" not in archive.namelist():
                raise ParseError("Office 文件结构无效")
            if sum(e.file_size for e in archive.infolist()) > MAX_EXPANDED:
                raise ParseError("Office 解压大小超过限制")
    elif ext in {"doc", "xls", "ppt"} and not data.startswith(bytes.fromhex("d0cf11e0a1b11ae1")):
        raise ParseError("Office 文件头无效")
