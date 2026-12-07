"""Private model settings. No credential echo, including validation errors."""

import json
import uuid
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr, ValidationError
from sqlalchemy import delete, select

from app.db import SessionDep
from app.deps import CurrentUser
from app.models import ModelConnection, User
from app.native_gis import connections as service

router = APIRouter(prefix="/model-connection", tags=["gis"])


class ConnectionIn(BaseModel):
    mode: Literal["platform", "personal"] = "personal"
    expected_id: uuid.UUID | None = None
    name: str = Field(default="我的 API", min_length=1, max_length=80)
    provider: Literal["deepseek", "compatible"] = "deepseek"
    base_url: str = Field(default="https://api.deepseek.com", max_length=1000)
    model: str = Field(default="", max_length=160)
    api_key: SecretStr | None = None


async def input_body(request: Request):
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 16000:
            raise HTTPException(413, "连接配置过大")
    try:
        data = ConnectionIn.model_validate_json(raw)
        if any(ord(c) < 32 for c in data.model + data.name):
            raise ValueError()
        if data.api_key is not None:
            key = data.api_key.get_secret_value()
            if not 1 <= len(key) <= 4096 or any(c.isspace() or ord(c) < 32 for c in key):
                raise ValueError()
        return data
    except (ValidationError, ValueError):
        raise HTTPException(422, "连接配置无效，请检查字段长度、模型 ID 和 Key 格式") from None


async def draft_connection(db, user, body):
    base = service.validate_url(body.base_url)
    old = await service.profile(db, user.id, user.native_model_profile_id)
    if body.expected_id != user.native_model_profile_id:
        raise HTTPException(409, "连接已在其他窗口更新，请重新打开设置")
    if body.api_key is not None:
        key = body.api_key.get_secret_value()
    elif old and old.base_url == base and old.provider == body.provider:
        key = service.from_profile(old).key
    else:
        raise HTTPException(422, "新连接或地址已变更，请重新输入 API Key")
    return service.Connection(body.model.strip(), base, key, True)


@router.get("")
async def read(user: CurrentUser, db: SessionDep):
    return await service.configuration(db, user)


@router.put("")
async def update(request: Request, user: CurrentUser, db: SessionDep):
    body = await input_body(request)
    locked = await db.scalar(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if body.expected_id != locked.native_model_profile_id:
        raise HTTPException(409, "连接已在其他窗口更新，请重新打开设置")
    if body.mode == "platform":
        locked.native_model_mode = "platform"
    else:
        candidate = await draft_connection(db, locked, body)
        if not candidate.model:
            raise HTTPException(422, "请选择或填写模型 ID")
        # Check egress even before saving, while each actual request pins DNS again.
        await service.public_address(httpx.URL(candidate.base_url).host)
        p = ModelConnection(
            user_id=user.id,
            name=body.name.strip(),
            provider=body.provider,
            base_url=candidate.base_url,
            model=candidate.model,
            key_ciphertext=service.cipher().encrypt(candidate.key.encode()).decode(),
        )
        db.add(p)
        await db.flush()
        locked.native_model_profile_id = p.id
        locked.native_model_mode = "personal"
    await db.commit()
    return await service.configuration(db, locked)


@router.delete("")
async def remove(user: CurrentUser, db: SessionDep):
    locked = await db.scalar(select(User).where(User.id == user.id).with_for_update())
    locked.native_model_profile_id = None
    if locked.native_model_mode == "personal":
        locked.native_model_mode = "unconfigured"
    # Revokes all saved revisions, including those pinned by an older turn.
    await db.execute(delete(ModelConnection).where(ModelConnection.user_id == user.id))
    await db.commit()
    return await service.configuration(db, locked)


@router.post("/models")
async def discover(request: Request, user: CurrentUser, db: SessionDep):
    body = await input_body(request)
    c = await draft_connection(db, user, body)
    result = await service.transport(c, "/models")
    if not isinstance(result, dict) or not isinstance(result.get("data"), list):
        raise HTTPException(502, "服务没有返回模型列表，可按提供商文档手动填写模型 ID")
    items = []
    for item in result["data"][:500]:
        if (
            isinstance(item, dict)
            and isinstance(item.get("id"), str)
            and 0 < len(item["id"]) <= 160
        ):
            items.append({"id": item["id"], "name": str(item.get("name") or item["id"])[:200]})
    return {"models": items, "message": "模型列表来自该服务；可列出不等于已经验证工具调用。"}


@router.post("/test")
async def test(request: Request, user: CurrentUser, db: SessionDep):
    body = await input_body(request)
    c = await draft_connection(db, user, body)
    if not c.model:
        raise HTTPException(422, "请先选择模型")
    payload = {
        "model": c.model,
        "stream": False,
        "max_tokens": 128,
        "messages": [
            {"role": "user", "content": "Call connection_probe with ok=true. Do nothing else."}
        ],
        "tools": [
            {
                "type": "function",
                "function": {
                    "name": "connection_probe",
                    "description": "Read-only connection test; never executes GIS.",
                    "parameters": {
                        "type": "object",
                        "properties": {"ok": {"type": "boolean"}},
                        "required": ["ok"],
                    },
                },
            }
        ],
        "tool_choice": {"type": "function", "function": {"name": "connection_probe"}},
    }
    if body.provider == "deepseek":
        payload["thinking"] = {"type": "disabled"}
    result = await service.transport(c, "/chat/completions", payload)
    try:
        calls = result["choices"][0]["message"]["tool_calls"]
        valid = len(calls) == 1 and calls[0]["function"]["name"] == "connection_probe"
        valid = valid and json.loads(calls[0]["function"]["arguments"]).get("ok") is True
    except (KeyError, IndexError, TypeError, ValueError):
        valid = False
    if not valid:
        raise HTTPException(422, "连接有响应，但未通过工具调用格式测试；不保证 GIS Agent 可用")
    return {"ok": True, "message": "基础连接与一次工具调用格式测试通过；未执行 GIS 操作。"}
