import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import storage
from app.config import get_settings
from app.db import SessionFactory
from app.routers import (
    admin,
    archive,
    assets,
    assistant_files,
    auth,
    dem,
    harness,
    health,
    model_connections,
    native_gis,
    workbench,
)
from app.services import auth as auth_service

settings = get_settings()
logger = logging.getLogger(__name__)


class SPAStaticFiles(StaticFiles):
    """Serve index.html for client-side routes such as /admin and /editor/:id."""

    async def get_response(self, path: str, scope):  # type: ignore[no-untyped-def]
        # Unknown backend routes must never become cacheable index.html responses.
        if path.strip("/").split("/", 1)[0] in {"api", "events"}:
            raise StarletteHTTPException(status_code=404)
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if path.strip("/").split("/", 1)[0] in {"manual", "plugins"}:
                raise
            if exc.status_code == 404 and scope["method"] in {"GET", "HEAD"}:
                return await super().get_response("index.html", scope)
            raise


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    await asyncio.to_thread(storage.ensure_bucket)
    if settings.admin_password:
        try:
            async with SessionFactory() as session:
                await auth_service.ensure_admin(session)
        except Exception:
            logger.exception("管理员账号初始化失败")
    from app.native_gis.attachments import worker

    stop = asyncio.Event()
    tasks = (
        [asyncio.create_task(worker(stop, remote)) for remote in (False, True)]
        if settings.assistant_worker_enabled
        else []
    )
    try:
        yield
    finally:
        stop.set()
        for task in tasks:
            task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title="经纬知图",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    lifespan=lifespan,
)


@app.middleware("http")
async def prevent_json_cache(request: Request, call_next):
    response = await call_next(request)
    if response.headers.get("content-type", "").split(";", 1)[0] == "application/json":
        # Account/project state and API errors must not survive a deployment in HTTP cache.
        response.headers["Cache-Control"] = "no-store"
    return response


api = APIRouter(prefix="/api")
api.include_router(health.router)
api.include_router(harness.router)
api.include_router(auth.router)
api.include_router(assets.router)
api.include_router(admin.router)
# Canonical paths and direct legacy aliases share endpoints, auth and ownership checks.
# Do not redirect legacy API requests: uploads and model POSTs must retain their bodies.
for gis_router in (native_gis.router, model_connections.router):
    api.include_router(gis_router, prefix="/gis")
    api.include_router(gis_router, prefix="/rustgis/native", include_in_schema=False)
api.include_router(assistant_files.router, prefix="/gis")
api.include_router(workbench.router)
api.include_router(dem.router)
api.include_router(archive.router)
api.include_router(archive.compatibility)
app.include_router(api)

# Disabled execution endpoints return an explicit response before the SPA mount.


@app.api_route(
    "/api/{path:path}", methods=["POST", "PUT", "PATCH", "DELETE"], include_in_schema=False
)
@app.api_route("/events/{path:path}", methods=["GET"], include_in_schema=False)
async def disabled_legacy(path: str):
    from fastapi import HTTPException

    if path.split("/", 1)[0] in {"sessions", "batches", "generations", "rustgis", "runs"}:
        raise HTTPException(410, "旧版执行功能已停用；历史和成果仍可查看。")
    raise HTTPException(404, "接口不存在")


# 生产环境下前端与 API 同源，静态产物由本服务托管；开发环境走 Vite dev proxy。
if settings.frontend_dist.is_dir():
    app.mount("/", SPAStaticFiles(directory=settings.frontend_dist, html=True), name="frontend")
