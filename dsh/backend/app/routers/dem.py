"""Offline DEM preparation for a live browser execution; never grants network authority."""

import asyncio
import uuid
from typing import Annotated

from fastapi import APIRouter, File, Header, HTTPException, UploadFile
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app.db import SessionDep
from app.deps import CurrentUser
from app.models import ToolRun
from app.models.tool_run import RunStatus
from app.native_gis import dem, harness, service

router = APIRouter(prefix="/gis", tags=["dem"])
slot = asyncio.Semaphore(1)


def public_url(url):
    for bucket in ("copernicus-dem-30m", "copernicus-dem-90m"):
        prefix = f"s3://{bucket}/"
        if url.startswith(prefix):
            return f"https://{bucket}.s3.amazonaws.com/" + url[len(prefix) :]
    return url


@router.post("/workspaces/{workspace_id}/dem/{execution_id}/prepare")
async def prepare_dem(
    workspace_id: uuid.UUID,
    execution_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    token: Annotated[str, Header(alias="X-Jwzt-Binding")],
    files: Annotated[list[UploadFile], File()],
):
    record = await service.load(db, workspace_id, user.id)
    binding = harness.check(record, token)
    run = await db.get(ToolRun, execution_id)
    if (
        not run
        or run.session_id != workspace_id
        or run.user_id != user.id
        or run.status != RunStatus.RUNNING
        or run.params.get("binding_id") != binding["id"]
    ):
        raise HTTPException(409, "DEM 执行已取消或不属于当前工程连接")
    op = run.params.get("operation", {})
    if op.get("kind") != "command" or op.get("command") != "raster.addDem":
        raise HTTPException(409, "此执行不是 DEM 导入")
    try:
        params = dict(op.get("params", {}))
        params["urls"] = [public_url(u) for u in params.get("urls", [])]
        spec = dem.DEMRequest.model_validate(params)
        if len(files) != len(spec.urls):
            raise ValueError("DEM 文件数量与已批准资产不一致")
        buffers = []
        for file in files:
            data = await file.read(dem.MAX_FILE + 1)
            if len(data) > dem.MAX_FILE or sum(map(len, buffers)) + len(data) > dem.MAX_TOTAL:
                raise ValueError("DEM 文件超过大小预算")
            buffers.append(data)
        if slot.locked():
            raise HTTPException(409, "已有 DEM 正在处理，请稍后重新请求")
        async with slot:
            result = await run_in_threadpool(dem.prepare, spec, buffers)
        # No candidate/asset is stored here. The browser must still deliver its held
        # native permit and pass the normal revision/cancellation checks to commit.
        await db.refresh(run)
        if run.status != RunStatus.RUNNING:
            raise HTTPException(409, "DEM 执行已取消，处理结果未导入")
        return result
    except (ValueError, ValidationError) as exc:
        raise HTTPException(422, str(exc)) from None
    finally:
        for file in files:
            await file.close()
