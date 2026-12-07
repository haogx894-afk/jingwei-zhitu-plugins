"""Public attachment APIs; GIS execution stays in the native browser Agent."""

import hashlib
import uuid
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Form, Header, HTTPException, Query, Response, UploadFile
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from sqlalchemy import select

from app import storage
from app.db import SessionDep
from app.deps import CurrentUser
from app.models import (
    AssistantAttachment,
    AssistantConversation,
    AssistantDispatch,
    SessionAsset,
)
from app.models.asset import AssetKind
from app.native_gis import attachment_parser as parser
from app.native_gis import attachment_provider as provider
from app.native_gis import attachments as service
from app.native_gis import connections
from app.native_gis import service as gis
from app.services.assets import store_file


class AttachmentRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def wrapped(request):
            try:
                return await handler(request)
            except HTTPException as exc:
                error = (
                    exc.detail
                    if isinstance(exc.detail, dict)
                    else {"code": "request_failed", "message": str(exc.detail), "retryable": False}
                )
                return JSONResponse(
                    {"error": error}, status_code=exc.status_code, headers=exc.headers
                )

        return wrapped


router = APIRouter(
    route_class=AttachmentRoute,
    prefix="/workspaces/{workspace_id}/assistant",
    tags=["assistant-files"],
)
Identifier = Annotated[str, Field(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9_.:-]+$")]
Purpose = Literal["auto", "text", "rich_layout", "gis"]


class ConversationIn(BaseModel):
    client_id: Identifier
    title: str = Field(default="新对话", min_length=1, max_length=120)


@router.post("/conversations", status_code=201)
async def create_conversation(
    workspace_id: uuid.UUID, payload: ConversationIn, user: CurrentUser, db: SessionDep
):
    await gis.load(db, workspace_id, user.id, lock=True)
    item = await db.scalar(
        select(AssistantConversation).where(
            AssistantConversation.workspace_id == workspace_id,
            AssistantConversation.client_id == payload.client_id,
        )
    )
    if item is None:
        item = AssistantConversation(workspace_id=workspace_id, **payload.model_dump())
        db.add(item)
        await db.commit()
    return {"id": str(item.id), "client_id": item.client_id, "title": item.title}


@router.get("/conversations")
async def list_conversations(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)
    items = await db.scalars(
        select(AssistantConversation)
        .where(AssistantConversation.workspace_id == workspace_id)
        .order_by(AssistantConversation.created_at.desc())
        .limit(500)
    )
    return {"items": [{"id": str(i.id), "client_id": i.client_id, "title": i.title} for i in items]}


@router.get("/files/capabilities")
async def capabilities(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)

    try:
        connection = await connections.selected(db, user)
        remote = provider.supported(connection)
        model = connection.model
    except HTTPException:
        remote, model = False, "未配置"
    return {
        "contract_version": 1,
        "enabled": True,
        "model": model,
        "supported_extensions": sorted(parser.LOCAL | (parser.REMOTE if remote else set())),
        "purposes": ["auto", "text", "gis", *(["rich_layout"] if remote else [])],
        "max_files_per_message": 20,
        "max_file_bytes": parser.MAX_FILE,
        "max_batch_bytes": parser.MAX_EXPANDED,
        "max_parallel_uploads": 3,
        "provider_documents_enabled": remote,
        "reason": None if remote else "GIS与文本可本地解析；文档需官方 DeepSeek 文件连接",
    }


@router.post("/files", status_code=202)
async def upload_file(
    workspace_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    file: UploadFile,
    conversation_id: Annotated[uuid.UUID, Form()],
    client_file_id: Annotated[str, Form(min_length=1, max_length=160)],
    purpose: Annotated[Purpose, Form()] = "auto",
    idempotency_key: Annotated[str | None, Header()] = None,
):
    await gis.load(db, workspace_id, user.id, lock=True)
    await service.conversation(db, workspace_id, conversation_id)
    if idempotency_key != client_file_id:
        service.fail(422, "invalid_idempotency_key", "上传需使用一致的客户端文件标识与幂等键")
    name = Path((file.filename or "file").replace("\\", "/")).name[:120]
    if not name or any(ord(c) < 32 for c in name):
        service.fail(422, "invalid_filename", "文件名无效")
    ext = Path(name).suffix.lower().lstrip(".")
    if ext not in parser.LOCAL | parser.REMOTE:
        service.fail(422, "unsupported_type", "不支持此格式；Shapefile请将配套文件打包为 ZIP")
    raw = await file.read(parser.MAX_FILE + 1)
    if not raw:
        service.fail(422, "empty_file", "文件为空")
    if len(raw) > parser.MAX_FILE:
        service.fail(413, "file_too_large", "单文件不能超过 20 MiB")
    digest = hashlib.sha256(raw).hexdigest()
    existing = await db.scalar(
        select(AssistantAttachment).where(
            AssistantAttachment.conversation_id == conversation_id,
            AssistantAttachment.client_file_id == client_file_id,
        )
    )
    if existing:
        if (existing.data["sha256"], existing.data["filename"], existing.data["purpose"]) != (
            digest,
            name,
            purpose,
        ):
            service.fail(409, "idempotency_conflict", "同一文件标识已用于其他内容")
        if existing.detached:
            service.fail(409, "file_detached", "此附件已移除，请使用新文件标识")
        return service.public(existing, workspace_id)
    pending = list(
        await db.scalars(
            select(AssistantAttachment).where(
                AssistantAttachment.conversation_id == conversation_id,
                AssistantAttachment.committed.is_(False),
                AssistantAttachment.detached.is_(False),
            )
        )
    )
    if len(pending) >= 20 or sum(f.data["bytes"] for f in pending) + len(raw) > parser.MAX_EXPANDED:
        service.fail(413, "batch_limit", "本次草稿最多 20 个文件、合计 100 MiB")
    remote = ext in parser.REMOTE
    if purpose == "gis" and remote:
        service.fail(422, "unsupported_type", "该格式不能作为 GIS 数据解析")
    if purpose == "rich_layout" and not remote:
        service.fail(422, "unsupported_type", "GIS与文本数据不使用图文解析模式")
    connection = await connections.selected(db, user) if remote else None
    if remote and not provider.supported(connection):
        service.fail(409, "model_incompatible", "文档解析需官方 DeepSeek 连接与 deepseek-flash")
    media = {
        "geojson": "application/geo+json",
        "json": "application/json",
        "csv": "text/csv",
        "txt": "text/plain",
        "md": "text/markdown",
        "pdf": "application/pdf",
        "zip": "application/zip",
    }.get(ext, "application/octet-stream")
    asset = await store_file(
        db,
        user.id,
        raw,
        AssetKind.DATASET,
        {
            "filename": name,
            "workspace_id": str(workspace_id),
            "assistant_attachment": True,
            "sha256": digest,
        },
        ext,
        media,
    )
    item = AssistantAttachment(
        conversation_id=conversation_id,
        asset_id=asset.id,
        client_file_id=client_file_id,
        data={
            "filename": name,
            "extension": ext,
            "bytes": len(raw),
            "media_type": media,
            "purpose": purpose,
            "sha256": digest,
            "kind": "image"
            if ext in {"png", "jpg", "jpeg", "gif", "webp", "bmp"}
            else "document"
            if remote
            else "gis"
            if ext in {"geojson", "zip", "gpkg", "tif", "tiff"}
            else "text",
            "remote": remote,
            "connection": provider.fingerprint(connection) if connection else None,
            "provider_purpose": "user_data"
            if ext in {"xls", "xlsx"}
            else "rich_layout_recognition"
            if purpose == "rich_layout"
            or (purpose == "auto" and ext in {"png", "jpg", "jpeg", "gif", "webp", "bmp"})
            else "text_recognition",
        },
    )
    db.add(item)
    db.add(SessionAsset(session_id=workspace_id, asset_id=asset.id, position=0))
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        await storage.delete(asset.storage_key)
        raise
    return service.public(item, workspace_id)


@router.get("/files")
async def list_files(
    workspace_id: uuid.UUID, conversation_id: uuid.UUID, user: CurrentUser, db: SessionDep
):
    await gis.load(db, workspace_id, user.id)
    await service.conversation(db, workspace_id, conversation_id)
    files = await db.scalars(
        select(AssistantAttachment)
        .where(
            AssistantAttachment.conversation_id == conversation_id,
            AssistantAttachment.detached.is_(False),
        )
        .order_by(AssistantAttachment.created_at)
        .limit(500)
    )
    return {"items": [service.public(f, workspace_id) for f in files]}


@router.get("/files/{file_id}")
async def inspect_file(
    workspace_id: uuid.UUID, file_id: uuid.UUID, user: CurrentUser, db: SessionDep
):
    await gis.load(db, workspace_id, user.id)
    return service.public(await service.file_record(db, workspace_id, file_id), workspace_id)


@router.post("/files/{file_id}/retry")
async def retry(workspace_id: uuid.UUID, file_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)
    f = await service.file_record(db, workspace_id, file_id, lock=True)
    if f.committed or f.stage not in {"failed", "cancelled"}:
        service.fail(409, "invalid_state", "已发送或非失败/取消状态的附件不能重试")
    if (f.data.get("error") or {}).get("code") == "provider_unknown" or (
        f.data["remote"] and f.stage == "cancelled"
    ):
        service.fail(409, "provider_unknown", "供应商结果或计费可能已发生，请先核对记录")
    if f.data["remote"]:
        c = await connections.selected(db, user)
        if provider.fingerprint(c) != f.data["connection"]:
            service.fail(409, "credential_changed", "模型连接已变化，请重新选择附件")
    f.stage, f.lease_until = "queued", None
    f.data = {**f.data, "error": None}
    f.revision += 1
    await db.commit()
    return service.public(f, workspace_id)


@router.post("/files/{file_id}/cancel")
async def cancel(workspace_id: uuid.UUID, file_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)
    f = await service.file_record(db, workspace_id, file_id, lock=True)
    if f.committed:
        service.fail(409, "file_committed", "已发送的附件不能取消")
    if f.stage in {"queued", "parsing"}:
        f.stage = "cancel_requested" if f.stage == "parsing" else "cancelled"
        f.revision += 1
        await db.commit()
    return service.public(f, workspace_id)


@router.delete("/files/{file_id}", status_code=204)
async def detach(workspace_id: uuid.UUID, file_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)
    f = await service.file_record(db, workspace_id, file_id, lock=True)
    if f.committed:
        service.fail(409, "file_committed", "已发送附件属于历史消息，不能删除其引用")
    f.detached = True
    if f.stage in {"queued", "parsing"}:
        f.stage = "cancel_requested" if f.stage == "parsing" else "cancelled"
    f.revision += 1
    await db.commit()
    return Response(status_code=204)


class MessageIn(BaseModel):
    conversation_id: uuid.UUID
    client_message_id: Identifier
    text: str = Field(min_length=1, max_length=6000)
    attachment_ids: list[uuid.UUID] = Field(max_length=20)
    expected_project_revision: int = Field(ge=0)


@router.post("/messages", status_code=202)
async def send(
    workspace_id: uuid.UUID,
    payload: MessageIn,
    user: CurrentUser,
    db: SessionDep,
    idempotency_key: Annotated[str | None, Header()] = None,
):
    record = await gis.load(db, workspace_id, user.id, lock=True)
    await service.conversation(db, workspace_id, payload.conversation_id)
    if idempotency_key != payload.client_message_id or not payload.text.strip():
        service.fail(422, "invalid_message", "消息不能为空且需一致的幂等键")
    canonical = payload.model_dump(mode="json")
    existing = await db.scalar(
        select(AssistantDispatch).where(
            AssistantDispatch.conversation_id == payload.conversation_id,
            AssistantDispatch.client_message_id == payload.client_message_id,
        )
    )
    if existing:
        if existing.data["request"] != canonical:
            service.fail(409, "idempotency_conflict", "同一消息标识已用于其他内容")
        return await service.dispatch_output(db, existing)
    if (
        record.document["rustgis_native"].get("project_revision", 0)
        != payload.expected_project_revision
    ):
        service.fail(409, "project_changed", "工程版本已变化，请重新读取")
    if len(set(payload.attachment_ids)) != len(payload.attachment_ids):
        service.fail(422, "duplicate_attachment", "附件不能重复引用")
    c = await connections.selected(db, user)
    files = []
    for id in payload.attachment_ids:
        f = await service.file_record(db, workspace_id, id, lock=True)
        if f.conversation_id != payload.conversation_id:
            service.fail(409, "conversation_mismatch", "附件不属于本次会话")
        if f.stage != "ready":
            service.fail(409, "file_not_ready", "所有附件需解析成功后再发送")
        if f.data["remote"] and f.data["connection"] != provider.fingerprint(c):
            service.fail(409, "credential_changed", "文件所属模型连接已变化")
        files.append(f)
    if sum(f.data["bytes"] for f in files) > parser.MAX_EXPANDED:
        service.fail(413, "batch_limit", "本条消息附件合计超过 100 MiB")
    item = AssistantDispatch(
        conversation_id=payload.conversation_id,
        client_message_id=payload.client_message_id,
        data={
            "request": canonical,
            "text": payload.text,
            "attachment_ids": canonical["attachment_ids"],
            "revision": payload.expected_project_revision,
            "gis_digest": await service.project_digest(db, record),
            "connection": provider.fingerprint(c),
        },
    )
    db.add(item)
    for f in files:
        f.committed = True
    await db.flush()
    await service.context_for_turn(db, record, item.id, c, None)
    await db.commit()
    return await service.dispatch_output(db, item)


@router.get("/messages")
async def messages(
    workspace_id: uuid.UUID,
    conversation_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=500),
):
    await gis.load(db, workspace_id, user.id)
    await service.conversation(db, workspace_id, conversation_id)
    items = await db.scalars(
        select(AssistantDispatch)
        .where(AssistantDispatch.conversation_id == conversation_id)
        .order_by(AssistantDispatch.created_at.desc())
        .limit(limit)
    )
    return {"items": [await service.dispatch_output(db, item) for item in items]}


@router.get("/messages/{turn_id}")
async def message(workspace_id: uuid.UUID, turn_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await gis.load(db, workspace_id, user.id)
    item = await db.get(AssistantDispatch, turn_id)
    if not item:
        service.fail(404, "not_found", "消息不存在")
    await service.conversation(db, workspace_id, item.conversation_id)
    result = await service.dispatch_output(db, item)
    result["attachments"] = [
        service.public(await service.file_record(db, workspace_id, uuid.UUID(v)), workspace_id)
        for v in item.data["attachment_ids"]
    ]
    return result
