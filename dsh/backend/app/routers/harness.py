"""Account-owned Harness grants and deterministic browser execution receipts."""

import base64
import binascii
import json
import uuid
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.db import SessionDep
from app.deps import CurrentUser
from app.native_gis import harness, projects, service

router = APIRouter(prefix="/gis/workspaces/{workspace_id}/harness", tags=["harness"])
Token = Annotated[str, Header(alias="X-Jwzt-Binding", min_length=32, max_length=128)]


class BindIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(min_length=1, max_length=160)
    session_title: str | None = Field(default=None, max_length=80)
    expected_revision: int = Field(ge=0)


class HeartbeatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_title: str | None = Field(default=None, max_length=80)
    resume_revision: int | None = Field(default=None, ge=0, strict=True)


class BeginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    execution_id: uuid.UUID
    expected_revision: int = Field(ge=0)
    operation: dict
    changes_project: bool | None = Field(default=None, strict=True)

    @field_validator("operation")
    @classmethod
    def bounded_operation(cls, value):
        if len(json.dumps(value, ensure_ascii=False).encode()) > 1024 * 1024:
            raise ValueError("操作参数超过 1 MiB")
        return value


class CommitIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str | None = Field(default=None, max_length=32 * 1024 * 1024)
    text_gzip_base64: str | None = Field(
        default=None, max_length=4 * ((projects.MAX_TRANSFER_BYTES + 2) // 3)
    )
    warnings: list[str] = Field(default_factory=list, max_length=100)
    result: dict

    @model_validator(mode="after")
    def one_snapshot(self):
        if (self.text is None) == (self.text_gzip_base64 is None):
            raise ValueError("工程快照必须提供 text 或 text_gzip_base64，且只能提供一种")
        return self

    def snapshot(self):
        if self.text is not None:
            return self.text
        try:
            data = base64.b64decode(self.text_gzip_base64, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, "压缩工程编码无效，候选未提交") from None
        return projects.decompress(data)

    @field_validator("result")
    @classmethod
    def bounded_result(cls, value):
        if len(json.dumps(value, ensure_ascii=False).encode()) > 4 * 1024 * 1024:
            raise ValueError("执行回执超过 4 MiB，请缩小查询范围")
        return value


class ExportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data_base64: str = Field(max_length=45 * 1024 * 1024)
    filename: str = Field(min_length=1, max_length=120)


@router.post("/binding")
async def bind(workspace_id: uuid.UUID, payload: BindIn, user: CurrentUser, db: SessionDep):
    return await harness.acquire(
        db,
        await service.load(db, workspace_id, user.id, lock=True),
        payload.session_id,
        payload.expected_revision,
        session_title=payload.session_title,
    )


@router.post("/heartbeat")
async def heartbeat(workspace_id: uuid.UUID, token: Token, user: CurrentUser, db: SessionDep, payload: HeartbeatIn | None = None):
    return await harness.renew(db, await service.load(db, workspace_id, user.id, lock=True), token,
                               resume_revision=payload.resume_revision if payload else None,
                               session_title=payload.session_title if payload else None)


@router.delete("/binding")
async def release(workspace_id: uuid.UUID, token: Token, user: CurrentUser, db: SessionDep):
    return await harness.release(
        db, await service.load(db, workspace_id, user.id, lock=True), token
    )


@router.post("/executions")
async def begin(
    workspace_id: uuid.UUID, payload: BeginIn, token: Token, user: CurrentUser, db: SessionDep
):
    return await harness.begin(
        db,
        await service.load(db, workspace_id, user.id, lock=True),
        token,
        payload.execution_id,
        payload.expected_revision,
        payload.operation,
        payload.changes_project,
    )


@router.get("/executions/{execution_id}")
async def inspect(
    workspace_id: uuid.UUID,
    execution_id: uuid.UUID,
    token: Token,
    user: CurrentUser,
    db: SessionDep,
):
    record = await service.load(db, workspace_id, user.id, lock=True)
    return harness.receipt(await harness.execution(db, record, token, execution_id))


@router.post("/executions/{execution_id}/cancel")
async def cancel(
    workspace_id: uuid.UUID,
    execution_id: uuid.UUID,
    token: Token,
    user: CurrentUser,
    db: SessionDep,
):
    return await harness.cancel(
        db, await service.load(db, workspace_id, user.id, lock=True), token, execution_id
    )


@router.post("/executions/{execution_id}/commit")
async def commit(
    workspace_id: uuid.UUID,
    execution_id: uuid.UUID,
    payload: CommitIn,
    token: Token,
    user: CurrentUser,
    db: SessionDep,
):
    record = await service.load(db, workspace_id, user.id, lock=True)
    await harness.execution(db, record, token, execution_id)
    return await harness.commit(
        db, record, token, execution_id, payload.snapshot(), payload.warnings, payload.result
    )


@router.post("/executions/{execution_id}/export")
async def export(
    workspace_id: uuid.UUID,
    execution_id: uuid.UUID,
    payload: ExportIn,
    token: Token,
    user: CurrentUser,
    db: SessionDep,
):
    try:
        data = base64.b64decode(payload.data_base64, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(422, "导出文件编码无效") from None
    return await harness.export(
        db,
        await service.load(db, workspace_id, user.id, lock=True),
        token,
        execution_id,
        data,
        payload.filename,
    )
