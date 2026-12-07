"""Named references to immutable, already saved native project assets."""

import uuid

from fastapi import HTTPException

from app.models import FigureVersion


def retain(db, record, name, revision, *, execution_id=None):
    state = record.document["rustgis_native"]
    if state.get("project_revision", 0) != revision:
        raise HTTPException(409, "工程已变化，请重新保存版本")
    if not state.get("project_asset_id"):
        raise HTTPException(422, "请先保存工程")
    row = FigureVersion(
        id=uuid.uuid4(),
        session_id=record.id,
        asset_id=uuid.UUID(state["project_asset_id"]),
        document={
            "native_workbench": True,
            "name": name,
            "revision": revision,
            "sha256": state["project_sha256"],
            "workbench": record.document.get("workbench", {}),
            **({"automatic": True, "execution_id": str(execution_id)} if execution_id else {}),
        },
    )
    db.add(row)
    return {"id": str(row.id), **row.document}
