"""Read-only legacy archive. Never imports planners, tool registries, or recovery code."""

import uuid

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.db import SessionDep
from app.deps import CurrentUser
from app.models import AgentRun, Asset, EditSession, SessionAsset, ToolRun
from app.schemas.asset import AssetOut

router = APIRouter(prefix="/archive", tags=["archive"])
compatibility = APIRouter(tags=["archive-compatibility"])


def summary(record):
    return {
        "id": record.id,
        "title": record.title,
        "updated_at": record.updated_at,
        "kind": "gis-experiment"
        if record.document.get("rustgis")
        else "scientific"
        if record.document.get("figure")
        else "image",
    }


def message(turn):
    return {
        "id": turn.id,
        "goal": turn.goal,
        "reply": turn.reply,
        "status": turn.status,
        "error": turn.error,
        "created_at": turn.created_at,
        "steps": turn.plan,
        "read_only": True,
    }


def page(items, limit, offset):
    return {"items": items[:limit], "next_offset": offset + limit if len(items) > limit else None}


async def owned(db, session_id, user_id):
    record = await db.scalar(
        select(EditSession).where(EditSession.id == session_id, EditSession.user_id == user_id)
    )
    if record is None or "rustgis_native" in record.document:
        raise HTTPException(404, "归档会话不存在；当前 GIS 工程请从工作区打开")
    return record


@router.get("/sessions")
async def sessions(
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    records = await db.scalars(
        select(EditSession)
        .where(EditSession.user_id == user.id, ~EditSession.document.has_key("rustgis_native"))
        .order_by(EditSession.updated_at.desc(), EditSession.id)
        .offset(offset)
        .limit(limit + 1)
    )
    return page([summary(r) for r in records], limit, offset)


@compatibility.get("/sessions/{session_id}")
@compatibility.get("/rustgis/sessions/{session_id}")
@router.get("/sessions/{session_id}")
async def session_detail(session_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    return summary(await owned(db, session_id, user.id))


@router.get("/sessions/{session_id}/messages")
async def messages(
    session_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    await owned(db, session_id, user.id)
    turns = await db.scalars(
        select(AgentRun)
        .where(AgentRun.session_id == session_id, AgentRun.user_id == user.id)
        .order_by(AgentRun.created_at, AgentRun.id)
        .offset(offset)
        .limit(limit + 1)
    )
    return page([message(t) for t in turns], limit, offset)


@router.get("/sessions/{session_id}/assets")
async def assets(
    session_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    record = await owned(db, session_id, user.id)
    ids = select(SessionAsset.asset_id).where(SessionAsset.session_id == session_id)
    records = await db.scalars(
        select(Asset)
        .where(
            Asset.user_id == user.id,
            (Asset.id.in_(ids))
            | (Asset.id.in_([record.original_asset_id, record.current_asset_id])),
        )
        .order_by(Asset.created_at, Asset.id)
        .offset(offset)
        .limit(limit + 1)
    )
    return page([AssetOut.of(a) for a in records], limit, offset)


@router.get("/runs/{run_id}")
async def run_detail(run_id: uuid.UUID, user: CurrentUser, db: SessionDep):
    run = await db.scalar(select(ToolRun).where(ToolRun.id == run_id, ToolRun.user_id == user.id))
    if run is None:
        raise HTTPException(404, "历史任务不存在")
    asset_ids = []
    for value in (run.result.get("asset_ids") or []):
        try:
            asset_ids.append(uuid.UUID(str(value)))
        except ValueError:
            continue
    records = await db.scalars(
        select(Asset).where(Asset.id.in_(asset_ids), Asset.user_id == user.id)
    )
    return {
        "id": run.id,
        "session_id": run.session_id,
        "tool": run.tool,
        "status": run.status,
        "error": run.error,
        "result": run.result,
        "assets": [AssetOut.of(a) for a in records],
        "read_only": True,
    }


# Old clients can still read. These aliases do not load the old executor.
@compatibility.get("/sessions")
@compatibility.get("/rustgis/sessions")
async def old_sessions(
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return (await sessions(user, db, limit, offset))["items"]


@compatibility.get("/sessions/{session_id}/messages")
@compatibility.get("/rustgis/sessions/{session_id}/messages")
async def old_messages(
    session_id: uuid.UUID,
    user: CurrentUser,
    db: SessionDep,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return (await messages(session_id, user, db, limit, offset))["items"]


compatibility.add_api_route("/runs/{run_id}", run_detail, methods=["GET"])
