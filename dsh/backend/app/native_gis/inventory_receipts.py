"""Observe a saved native report; this is execution bookkeeping, not server-side GIS QA."""

import json

from sqlalchemy import select

from app.models import AgentRun
from app.models.tool_run import RunStatus


async def observe_saved(db, record, project):
    checkpoint = project.get("_host_assistant")
    if not isinstance(checkpoint, dict) or checkpoint.get("complete") is not True:
        return
    if checkpoint.get("pending") or checkpoint.get("reason"):
        return
    ledger = checkpoint.get("ledger")
    if not isinstance(ledger, list) or not ledger or not isinstance(ledger[-1], dict):
        return
    receipt = ledger[-1]
    if (
        receipt.get("name") != "finish_inventory"
        or receipt.get("error") is not False
        or receipt.get("executed") is not True
    ):
        return
    raw = receipt.get("result")
    if not isinstance(raw, str) or len(raw) > 500_000:
        return
    try:
        report = json.loads(raw)
    except ValueError:
        return
    if not isinstance(report, dict) or report.get("kind") != "inventory_report_v1":
        return
    markdown = report.get("markdown")
    if not isinstance(markdown, str) or not markdown.strip() or len(markdown.encode()) > 100_000:
        return
    # Restored/imported history alone cannot authorize or finish a different server task.
    runs = await db.scalars(
        select(AgentRun)
        .where(
            AgentRun.user_id == record.user_id,
            AgentRun.session_id == record.id,
            AgentRun.status == RunStatus.RUNNING,
            AgentRun.goal == checkpoint.get("objective"),
        )
        .order_by(AgentRun.created_at.desc())
        .limit(32)
        .with_for_update()
    )
    for run in runs:
        calls = run.plan[-1].get("requested_calls", []) if run.plan else []
        if calls != [{"id": receipt.get("id"), "name": "finish_inventory"}]:
            continue
        run.reply = markdown
        run.status = RunStatus.SUCCEEDED
        run.outcome = "native_inventory_report"
        run.plan = [
            *run.plan,
            {
                "native_report_saved": True,
                "project_revision": record.document["rustgis_native"]["project_revision"],
                "semantic_qa_by_server": False,
            },
        ]
        break
