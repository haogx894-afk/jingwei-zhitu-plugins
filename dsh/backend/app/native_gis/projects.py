"""Immutable native project snapshots with optimistic concurrency across browser windows."""

import gzip
import hashlib
import json
import uuid
import zlib
from datetime import UTC, datetime

from fastapi import HTTPException

from app import storage
from app.models import SessionAsset
from app.models.asset import AssetKind
from app.native_gis import service
from app.services import assets
from app.services.assets import store_file

MAX_PROJECT_BYTES = 256 * 1024 * 1024
MAX_TRANSFER_BYTES = 32 * 1024 * 1024
MAX_EXPORT_BYTES = 32 * 1024 * 1024


def validate(text):
    if len(text.encode()) > MAX_PROJECT_BYTES:
        raise HTTPException(
            413, "工程解压后超过保存预算，云端上一版本未改变；当前修改仅在本机，请下载工程备份"
        )
    try:
        value = json.loads(text, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        maps = value["maps"]
        active = value["active_map"]
        if (
            not isinstance(value.get("name"), str)
            or not isinstance(maps, list)
            or not maps
            or type(active) is not int
            or not 0 <= active < len(maps)
            or any(not isinstance(m, dict) or not isinstance(m.get("layers"), list) for m in maps)
        ):
            raise ValueError()
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "不是有效的RustGIS工程快照") from None
    return text.encode()


def decompress(data):
    if len(data) > MAX_TRANSFER_BYTES:
        raise HTTPException(413, "压缩工程超过传输预算；云端上一版本未改变，请下载本机备份")
    try:
        decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
        raw = decoder.decompress(data, MAX_PROJECT_BYTES + 1)
        if len(raw) > MAX_PROJECT_BYTES or decoder.unconsumed_tail:
            raise HTTPException(413, "工程解压后超过保存预算；云端上一版本未改变，请下载本机备份")
        if not decoder.eof or decoder.unused_data:
            raise ValueError()
        return raw.decode("utf-8")
    except (ValueError, UnicodeError, zlib.error):
        raise HTTPException(422, "压缩工程损坏或不是 UTF-8 文本") from None


async def save(db, record, text, base_revision, warnings, *, binding_token=None):
    data = validate(text)
    digest = hashlib.sha256(data).hexdigest()
    record = await service.load(db, record.id, record.user_id, lock=True)
    from app.native_gis.harness import check
    check(record, binding_token)
    state = record.document["rustgis_native"]
    if state.get("project_sha256") == digest:
        return service.info(record)
    if state.get("project_revision", 0) != base_revision:
        raise HTTPException(
            409, "另一窗口已保存了更新版本。当前内容未覆盖，请先下载当前工程，再重新打开工作区。"
        )
    compressed = gzip.compress(data, compresslevel=6, mtime=0)
    if len(compressed) > MAX_TRANSFER_BYTES:
        raise HTTPException(413, "压缩工程超过存储预算；云端上一版本未改变，请下载本机备份")
    revision = base_revision + 1
    asset = await store_file(
        db,
        record.user_id,
        compressed,
        AssetKind.DATASET,
        {
            "rustgis_native": True,
            "filename": "project.rgis.gz",
            "encoding": "gzip",
            "project_revision": revision,
            "sha256": digest,
        },
        "rgis.gz",
        "application/gzip",
    )
    db.add(SessionAsset(session_id=record.id, asset_id=asset.id, position=revision))
    record.document = {
        **record.document,
        "rustgis_native": {
            **state,
            "project_revision": revision,
            "project_asset_id": str(asset.id),
            "project_sha256": digest,
            "project_encoding": "gzip",
            "saved_at": datetime.now(UTC).isoformat(),
            "save_warnings": warnings,
        },
    }
    if "finish_inventory" in text:
        from app.native_gis.inventory_receipts import observe_saved

        await observe_saved(db, record, json.loads(text))
    await db.commit()
    return service.info(record)


async def read(db, record):
    state = record.document["rustgis_native"]
    if not state.get("project_asset_id"):
        return {"revision": 0, "text": None, "warnings": []}
    asset = await assets.get_for_user(db, record.user_id, uuid.UUID(state["project_asset_id"]))
    if asset is None:
        raise HTTPException(409, "已保存工程的资产缺失，不能用空工程覆盖")
    data = await storage.get(asset.storage_key)
    text = decompress(data) if state.get("project_encoding") == "gzip" else data.decode()
    return {
        "revision": state["project_revision"],
        "sha256": state["project_sha256"],
        "text": text,
        "warnings": state.get("save_warnings", []),
    }


async def export_asset(db, record, data, filename, project_revision=None, *, binding_token=None, commit=True):
    from app.services.images import ImageRejected, probe

    if len(data) > MAX_EXPORT_BYTES:
        raise HTTPException(413, "导出文件超过32MB")
    is_pdf = data.startswith(b"%PDF-")
    is_svg = filename.lower().endswith(".svg")
    if is_svg:
        import xml.etree.ElementTree as ET

        try:
            if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
                raise ValueError()
            root = ET.fromstring(data)
            if root.tag.split("}")[-1] != "svg":
                raise ValueError()
            for node in root.iter():
                if node.tag.split("}")[-1] in {
                    "script",
                    "foreignObject",
                    "iframe",
                    "object",
                    "embed",
                }:
                    raise ValueError()
                for key, value in node.attrib.items():
                    if key.lower().startswith("on"):
                        raise ValueError()
                    if key.split("}")[-1] == "href" and not value.startswith(("#", "data:image/")):
                        raise ValueError()
        except (ValueError, ET.ParseError):
            raise HTTPException(422, "SVG 包含不支持或不安全内容") from None
    if not is_pdf and not is_svg:
        try:
            meta = probe(data)
        except ImageRejected as exc:
            raise HTTPException(422, str(exc)) from exc
        if meta.image_format != "PNG":
            raise HTTPException(422, "当前导出仅接受 PNG、PDF 或 SVG")
    record = await service.load(db, record.id, record.user_id, lock=True)
    from app.native_gis.harness import check
    check(record, binding_token)
    if binding_token and project_revision != record.document["rustgis_native"].get("project_revision", 0):
        raise HTTPException(409, "导出与当前已保存工程版本不一致")
    if project_revision is not None and project_revision > record.document["rustgis_native"].get(
        "project_revision", 0
    ):
        raise HTTPException(409, "导出引用的工程版本尚未保存")
    asset = await store_file(
        db,
        record.user_id,
        data,
        AssetKind.EXPORT,
        {
            "rustgis_native": True,
            "filename": filename[:120],
            "origin": "browser_export",
            "workspace_id": str(record.id),
            "project_revision": project_revision,
            "project_sha256": record.document["rustgis_native"].get("project_sha256")
            if project_revision == record.document["rustgis_native"].get("project_revision", 0) else None,
            "validated_svg": is_svg,
        },
        "svg" if is_svg else "pdf" if is_pdf else "png",
        "image/svg+xml" if is_svg else "application/pdf" if is_pdf else "image/png",
    )
    if not is_pdf and not is_svg:
        asset.width, asset.height, asset.has_alpha = meta.width, meta.height, meta.has_alpha
    db.add(SessionAsset(session_id=record.id, asset_id=asset.id, position=0))
    state = record.document["rustgis_native"]
    record.document = {
        **record.document,
        "rustgis_native": {**state, "exports": [*state.get("exports", [])[-19:], str(asset.id)]},
    }
    if commit:
        await db.commit()
    else:
        await db.flush()
    from app.schemas.asset import AssetOut

    return AssetOut.of(asset)
