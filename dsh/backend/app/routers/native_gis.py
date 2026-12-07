import json
import hashlib
import uuid
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select

from app.config import ROOT_DIR
from app.db import SessionDep
from app.deps import CurrentUser
from app.models import AgentRun, Asset, EditSession, SessionAsset
from app.native_gis import connections, projects, service

router = APIRouter(tags=["gis"])
WEB_ROOT = ROOT_DIR / ".data/rustgis-native/web-host"
BRIDGE = Path(__file__).resolve().parents[1] / "native_gis/bridge.js"


@router.get("/status")
async def status(user: CurrentUser, db: SessionDep):
    try:
        build = json.loads((WEB_ROOT / ".host-build.json").read_text())
        harness_ready = all(
            build.get(key) == hashlib.sha256((ROOT_DIR / "patches" / filename).read_bytes()).hexdigest()
            for key, filename in (
                ("harness_patch_sha256", "rustgis-harness.patch"),
                ("render_qa_patch_sha256", "rustgis-render-qa.patch"),
                ("file_import_patch_sha256", "rustgis-file-import.patch"),
            )
        )
    except (OSError, ValueError):
        harness_ready = False
    return {
        "installed": (WEB_ROOT / "index.html").is_file(),
        "version": "0.6.0+host.1",
        "host_ready": (WEB_ROOT / ".host-build.json").is_file(),
        "harness_protocol": 1,
        "harness_ready": harness_ready,
        "model": await connections.display_model(db, user),
    }


@router.get("/workspaces")
async def list_workspaces(user: CurrentUser, db: SessionDep, limit: int = Query(50, ge=1, le=500)):
    records = await db.scalars(
        select(EditSession)
        .where(EditSession.user_id == user.id, EditSession.document.has_key("rustgis_native"))
        .order_by(EditSession.updated_at.desc())
        .limit(limit)
    )
    return [service.info(record) for record in records]


@router.post("/workspaces", status_code=201)
async def create_workspace(user: CurrentUser, db: SessionDep):
    return service.info(await service.create(db, user))


@router.get("/workspaces/{workspace_id}")
async def get_workspace(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    return service.info(await service.load(db, workspace_id, user.id))


class RenameIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)


@router.patch("/workspaces/{workspace_id}")
async def rename_workspace(
    workspace_id: uuid.UUID, payload: RenameIn, request: Request, user: CurrentUser, db: SessionDep
):
    title = payload.title.strip()
    if not title or any(ord(c) < 32 for c in title):
        raise HTTPException(422, "工程名称无效")
    record = await service.load(db, workspace_id, user.id, lock=True)
    from app.native_gis.harness import check
    check(record, request.headers.get("X-Jwzt-Binding"))
    record.title = title
    record.document = {**record.document, "workspace_manually_named": True}
    await db.commit()
    return service.info(record)


@router.get("/workspaces/{workspace_id}/materials")
async def list_materials(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    from app.schemas.asset import AssetOut

    await service.load(db, workspace_id, user.id)
    records = await db.scalars(
        select(Asset)
        .join(SessionAsset, SessionAsset.asset_id == Asset.id)
        .where(SessionAsset.session_id == workspace_id, Asset.user_id == user.id)
        .order_by(Asset.created_at.desc())
        .limit(500)
    )
    return [
        AssetOut.of(a)
        for a in records
        if a.details.get("native_material") or a.kind.value == "export"
    ]


@router.post("/workspaces/{workspace_id}/materials", status_code=201)
async def upload_material(
    workspace_id: uuid.UUID, file: UploadFile, user: CurrentUser, db: SessionDep
):
    from app.models.asset import AssetKind, AssetSource
    from app.schemas.asset import AssetOut
    from app.services import assets
    from app.services.assets import store_file
    from app.services.images import ImageRejected

    await service.load(db, workspace_id, user.id)
    name = Path(file.filename or "material").name[:120]
    ext = Path(name).suffix.lower().lstrip(".")
    data = await file.read(20 * 1024 * 1024 + 1)
    if not data or len(data) > 20 * 1024 * 1024:
        raise HTTPException(413, "素材需在 1 字节至 20 MiB 内")
    if ext in {"png", "jpg", "jpeg", "webp"}:
        try:
            asset = await assets.create_from_bytes(
                db, user.id, data, AssetKind.ORIGINAL, AssetSource.UPLOAD
            )
        except ImageRejected as e:
            raise HTTPException(422, str(e)) from None
    elif ext in {"geojson", "json", "csv", "zip", "gpkg", "tif", "tiff"}:
        asset = await store_file(
            db, user.id, data, AssetKind.DATASET, {}, ext, "application/octet-stream"
        )
    else:
        raise HTTPException(
            422,
            "支持参考图、GeoJSON、CSV、Shapefile ZIP、GeoPackage 和 TIFF；"
            "其他格式请使用原生添加数据",
        )
    asset.details = {
        **asset.details,
        "native_material": True,
        "filename": name,
        "workspace_id": str(workspace_id),
    }
    db.add(SessionAsset(session_id=workspace_id, asset_id=asset.id, position=0))
    await db.commit()
    return AssetOut.of(asset)


class ProjectIn(BaseModel):
    text: str
    base_revision: int = Field(ge=0)
    warnings: list[str] = Field(default_factory=list, max_length=100)


class AgentStateIn(BaseModel):
    busy: bool


@router.post('/workspaces/{workspace_id}/agent-runs/{turn_id}/state')
async def agent_state(workspace_id: uuid.UUID, turn_id: uuid.UUID, payload: AgentStateIn,
                      user: CurrentUser, db: SessionDep):
    from app.native_gis import activity
    record = await service.load(db, workspace_id, user.id, lock=True)
    turn = await db.get(AgentRun, turn_id)
    return await activity.browser_state(db, record, turn, payload.busy)


@router.get("/workspaces/{workspace_id}/project")
async def read_project(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    return await projects.read(db, await service.load(db, workspace_id, user.id))


async def project_body(request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > projects.MAX_TRANSFER_BYTES:
            raise HTTPException(
                413, "工程传输超过预算；云端上一版本未改变，请使用压缩保存或下载本机备份"
            )
        data.extend(chunk)
    return bytes(data)


@router.put("/workspaces/{workspace_id}/project")
async def save_project(
    workspace_id: uuid.UUID, request: Request, user: CurrentUser, db: SessionDep
):
    record = await service.load(db, workspace_id, user.id)
    try:
        payload = ProjectIn.model_validate_json(await project_body(request))
    except ValidationError:
        # Do not echo the user's entire project in validation errors.
        raise HTTPException(422, "工程保存参数无效") from None
    return await projects.save(db, record, payload.text, payload.base_revision, payload.warnings, binding_token=request.headers.get("X-Jwzt-Binding"))


@router.put("/workspaces/{workspace_id}/project/archive")
async def save_compressed_project(
    workspace_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    db: SessionDep,
    x_base_revision: Annotated[int, Header(ge=0)],
):
    from urllib.parse import unquote

    record = await service.load(db, workspace_id, user.id)
    header = request.headers.get("X-Project-Warnings", "[]")
    if len(header) > 16000:
        raise HTTPException(422, "工程提示过长")
    try:
        warnings = json.loads(unquote(header))
        if (
            not isinstance(warnings, list)
            or len(warnings) > 100
            or any(not isinstance(v, str) for v in warnings)
        ):
            raise ValueError()
    except ValueError:
        raise HTTPException(422, "工程提示无效") from None
    text = projects.decompress(await project_body(request))
    return await projects.save(db, record, text, x_base_revision, warnings, binding_token=request.headers.get("X-Jwzt-Binding"))


@router.post("/workspaces/{workspace_id}/exports")
async def export_file(
    workspace_id: uuid.UUID,
    request: Request,
    file: UploadFile,
    user: CurrentUser,
    db: SessionDep,
    x_project_revision: Annotated[int | None, Header(ge=0)] = None,
):
    record = await service.load(db, workspace_id, user.id)
    return await projects.export_asset(
        db,
        record,
        await file.read(projects.MAX_EXPORT_BYTES + 1),
        file.filename or "figure.png",
        x_project_revision,
        binding_token=request.headers.get("X-Jwzt-Binding"),
    )


class HostScopeIn(BaseModel):
    objective: str = Field(max_length=6000)


@router.post("/workspaces/{workspace_id}/host-scope")
async def restore_host_scope(
    workspace_id: uuid.UUID, payload: HostScopeIn, user: CurrentUser, db: SessionDep
):
    import hashlib

    record = await service.load(db, workspace_id, user.id)
    key = hashlib.sha256(payload.objective.encode()).hexdigest()
    allowed = record.document["rustgis_native"].get("host_scopes", {}).get(key, [])
    allowed = [name for name in allowed if name == "export_figure"]
    return {"allowed": allowed}


# Cached clients get an explicit retirement response; no old executor is imported.
@router.post("/workspaces/{workspace_id}/image", include_in_schema=False)
@router.post("/workspaces/{workspace_id}/retouch", include_in_schema=False)
@router.get("/workspaces/{workspace_id}/results", include_in_schema=False)
async def retired_image_workflow(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await service.load(db, workspace_id, user.id)
    raise HTTPException(410, "旧版像素修图已停用；已有素材与成果请从归档查看")


@router.get("/workspaces/{workspace_id}/v1/models")
async def models(workspace_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    await service.load(db, workspace_id, user.id)
    return {
        "object": "list",
        "data": [{"id": (await connections.selected(db, user)).model, "object": "model"}],
    }


@router.post("/workspaces/{workspace_id}/v1/chat/completions")
async def completion(
    workspace_id: uuid.UUID,
    request: Request,
    user: CurrentUser,
    db: SessionDep,
    x_rustgis_turn: Annotated[uuid.UUID, Header()],
):
    record = await service.load(db, workspace_id, user.id)
    raw = await request.body()
    if len(raw) > 2_000_000:
        raise HTTPException(413, "对话上下文过大，请压缩历史或减少数据读取")
    try:
        payload = json.loads(raw)
        if (
            not isinstance(payload.get("messages"), list)
            or not 1 <= len(payload["messages"]) <= 256
        ):
            raise ValueError("invalid messages")
        if not isinstance(payload.get("tools", []), list) or len(payload.get("tools", [])) > 128:
            raise ValueError("invalid tools")
        return await service.respond(db, user, record, payload, x_rustgis_turn)
    except HTTPException as exc:
        error = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        return JSONResponse({"error": error}, status_code=exc.status_code)
    except (ValueError, TypeError, KeyError):
        return JSONResponse({"error": {"message": "无效模型请求或响应"}}, status_code=422)


@router.get("/bridge.js")
async def bridge(user: CurrentUser):
    return FileResponse(BRIDGE, media_type="text/javascript", headers={"Cache-Control": "no-store"})


@router.get("/app/{path:path}")
async def app_file(path: str, request: Request, user: CurrentUser, db: SessionDep):
    if path in ("", "index.html"):
        try:
            workspace = uuid.UUID(request.query_params.get("workspace", ""))
        except ValueError as exc:
            raise HTTPException(422, "缺少工作区标识") from exc
        await service.load(db, workspace, user.id)
        index = WEB_ROOT / "index.html"
        if not index.is_file():
            raise HTTPException(503, "请运行 scripts/build_rustgis_web.py 安装固定版本网页包")
        api_base = "/api/gis" if request.url.path.startswith("/api/gis/") else "/api/rustgis/native"
        config = {
            "api_base": api_base,
            "workspace": str(workspace),
            "user": str(user.id),
            "model": await connections.display_model(db, user),
        }
        boot = (
            "<script>window.GEO_AGENT_CONFIG="
            + json.dumps(config).replace("<", "\\u003c")
            + ";</script>"
        )
        boot += f'<script src="{api_base}/bridge.js"></script>'
        return HTMLResponse(
            index.read_text().replace("<head>", "<head>" + boot, 1),
            headers={"Cache-Control": "no-store"},
        )
    # Keep the upstream service worker from caching authenticated workspace bootstrap HTML.
    if path == "sw.js":
        return Response(
            "self.addEventListener('install',()=>self.skipWaiting());", media_type="text/javascript"
        )
    target = (WEB_ROOT / path).resolve()
    if not target.is_relative_to(WEB_ROOT.resolve()) or not target.is_file():
        raise HTTPException(404)
    return FileResponse(target, headers={"Cache-Control": "private, no-cache"})
