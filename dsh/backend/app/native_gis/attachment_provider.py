"""DeepSeek file transport; only official file-capable connections are accepted."""

import asyncio
import hashlib
from urllib.parse import urlsplit

import httpx

from app.native_gis.attachment_parser import ParseError


def supported(connection):
    url = urlsplit(connection.base_url)
    return (
        url.scheme == "https"
        and url.netloc == "api.deepseek.com"
        and url.path.rstrip("/") in {"", "/v1"}
        and connection.model == "deepseek-flash"
        and bool(connection.key)
    )


def fingerprint(connection):
    return hashlib.sha256(
        (
            connection.base_url
            + "\0"
            + connection.model
            + "\0"
            + (connection.profile_id or "platform")
            + "\0"
            + connection.key
        ).encode()
    ).hexdigest()


class ProviderUnknown(Exception):
    """Do not automatically retry an upload whose remote outcome is unknown."""


async def upload(connection, filename, data, purpose):
    if not supported(connection):
        raise ParseError("当前连接不支持文件：需官方 DeepSeek API 与 deepseek-flash")
    try:
        async with (
            asyncio.timeout(660),
            httpx.AsyncClient(timeout=660, follow_redirects=False, trust_env=False) as client,
        ):
            response = await client.post(
                connection.base_url.rstrip("/") + "/files",
                headers={"Authorization": "Bearer " + connection.key},
                data={
                    "purpose": purpose,
                    "expires_after[anchor]": "created_at",
                    "expires_after[seconds]": "86400",
                },
                files={"file": (filename, data, "application/octet-stream")},
            )
        if response.status_code >= 500 or 300 <= response.status_code < 400:
            raise ProviderUnknown()
        if response.status_code >= 400:
            raise ParseError(
                f"文件服务拒绝请求（HTTP {response.status_code}），请检查格式与连接权限"
            )
        result = response.json()
        if not isinstance(result.get("id"), str) or not result["id"].startswith("file-"):
            raise ProviderUnknown()
        return result
    except (httpx.HTTPError, TimeoutError, ValueError) as exc:
        if isinstance(exc, ParseError):
            raise
        raise ProviderUnknown() from exc
