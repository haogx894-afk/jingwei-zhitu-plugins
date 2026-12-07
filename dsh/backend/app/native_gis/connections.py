"""Account-scoped model selection; credentials never travel through the GIS project."""

import asyncio
import ipaddress
import json
import socket
import uuid
from contextvars import ContextVar
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from sqlalchemy import select

from app.config import get_settings
from app.models import ModelConnection, User


@dataclass(frozen=True)
class Connection:
    model: str
    base_url: str
    key: str = field(repr=False)
    personal: bool = False
    profile_id: str | None = None


current_connection: ContextVar[Connection | None] = ContextVar("gis_model_connection", default=None)


def cipher() -> Fernet:
    try:
        return Fernet(get_settings().model_credential_key)
    except (ValueError, TypeError):
        raise HTTPException(503, "管理员尚未配置个人 API 密钥加密，当前可使用平台服务") from None


def platform() -> Connection:
    s = get_settings()
    return Connection(
        s.planner_model,
        s.planner_base_url or f"{s.dashscope_base_url}/compatible-mode/v1",
        s.planner_api_key or s.dashscope_api_key,
    )


def validate_url(value: str) -> str:
    try:
        url = urlsplit(value.strip())
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
            or url.port not in (None, 443)
        ):
            raise ValueError()
        if any(c.isspace() or ord(c) < 32 for c in value) or "%" in url.netloc:
            raise ValueError()
        # Reject raw IPs here too; DNS is checked and pinned again on every outbound call.
        try:
            address = ipaddress.ip_address(url.hostname)
        except ValueError:
            address = None
        if address and not address.is_global:
            raise ValueError()
        return value.strip().rstrip("/")
    except ValueError:
        raise HTTPException(
            422, "API 地址须为公网 HTTPS 地址（443 端口），不含账号、查询参数或片段"
        ) from None


async def public_address(host: str) -> str:
    try:
        records = await asyncio.wait_for(
            asyncio.get_running_loop().getaddrinfo(host, 443, type=socket.SOCK_STREAM), timeout=10
        )
        ips = list(dict.fromkeys(item[4][0] for item in records))
        if not ips or any(not ipaddress.ip_address(ip).is_global for ip in ips):
            raise HTTPException(422, "API 地址不能指向本机、内网或保留地址")
        return ips[0]
    except (OSError, TimeoutError):
        raise HTTPException(502, "API 域名无法解析，请核对地址") from None


async def transport(connection: Connection, endpoint: str, body: dict | None = None):
    """Only external boundary. Personal endpoints are DNS-pinned with TLS SNI preserved."""
    if not connection.key:
        raise HTTPException(503, "尚未配置模型 API Key")
    url = httpx.URL(connection.base_url.rstrip("/") + endpoint)
    headers = {"Authorization": f"Bearer {connection.key}"}
    extensions = {}
    if connection.personal:
        validate_url(connection.base_url)
        ip = await public_address(url.host)
        headers["Host"] = url.host
        extensions["sni_hostname"] = url.host
        url = url.copy_with(host=ip)
    try:
        # HTTPX's read timeout resets for each chunk. Provider keep-alive bytes must
        # not extend one model request beyond its configured wall-clock budget.
        async with asyncio.timeout(get_settings().planner_timeout), httpx.AsyncClient(
            timeout=get_settings().planner_timeout, follow_redirects=False, trust_env=False
        ) as client:
            async with client.stream(
                "GET" if body is None else "POST",
                url,
                json=body,
                headers=headers,
                extensions=extensions,
            ) as response:
                if response.status_code in (401, 403):
                    raise HTTPException(502, "模型服务拒绝访问，请核对 API Key、地址和模型权限")
                if response.status_code == 402:
                    raise HTTPException(402, "模型账户余额不足，地图手动操作仍可使用")
                if response.status_code == 429:
                    raise HTTPException(429, "模型服务请求过于频繁，请稍后重试")
                if response.status_code >= 300:
                    raise HTTPException(
                        502, f"模型服务返回 HTTP {response.status_code}，请核对模型与接口配置"
                    )
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > (1_000_000 if body is None else 8_000_000):
                        raise HTTPException(502, "模型服务响应过大")
                return json.loads(data)
    except TimeoutError:
        raise HTTPException(502, "模型响应超时（已达总时限），已停止等待；本次未执行新的工具，请重试") from None
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "模型连接失败或响应不是有效 JSON，请核对服务配置") from None


async def profile(db, user_id, profile_id):
    if not profile_id:
        return None
    return await db.scalar(
        select(ModelConnection).where(
            ModelConnection.id == uuid.UUID(str(profile_id)), ModelConnection.user_id == user_id
        )
    )


def from_profile(p: ModelConnection) -> Connection:
    try:
        key = cipher().decrypt(p.key_ciphertext.encode()).decode()
    except (InvalidToken, UnicodeError):
        raise HTTPException(503, "个人 API 凭证无法解密，请重新配置连接") from None
    return Connection(p.model, p.base_url, key, True, str(p.id))


async def selected(db, user: User, binding: dict | None = None) -> Connection:
    if binding is not None:
        if binding.get("profile_id"):
            p = await profile(db, user.id, binding["profile_id"])
            if p is None:
                raise HTTPException(409, "本轮使用的 API 连接已删除，请选择连接后开启新一轮")
            return from_profile(p)
        current = platform()
        return Connection(binding["model"], binding["base_url"], current.key)
    if user.native_model_mode == "platform":
        return platform()
    if user.native_model_mode == "personal":
        p = await profile(db, user.id, user.native_model_profile_id)
        if p:
            return from_profile(p)
    raise HTTPException(409, "请先在 AI 连接设置中选择平台服务或配置自己的 API")


async def configuration(db, user):
    p = await profile(db, user.id, user.native_model_profile_id)
    try:
        cipher()
        encryption_ready = True
    except HTTPException:
        encryption_ready = False
    return {
        "mode": user.native_model_mode,
        "encryption_ready": encryption_ready,
        "platform": {"model": platform().model, "configured": bool(platform().key)},
        "personal": None
        if p is None
        else {
            "id": str(p.id),
            "name": p.name,
            "provider": p.provider,
            "base_url": p.base_url,
            "model": p.model,
            "key_configured": True,
        },
    }


async def display_model(db, user):
    if user.native_model_mode == "personal":
        item = await profile(db, user.id, user.native_model_profile_id)
        return item.model if item else "未配置"
    if user.native_model_mode == "unconfigured":
        return "未配置"
    return get_settings().planner_model
