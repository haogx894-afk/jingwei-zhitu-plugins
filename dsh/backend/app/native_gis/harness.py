"""Exclusive, expiring Harness authority over a saved GIS project.

Authority is server metadata, never imported from an .rgis file. Execution
receipts use the existing ToolRun ledger and share the project row lock.
"""
import hashlib
import secrets
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.models import AgentRun, ToolRun
from app.models.tool_run import RunStatus

TTL = 60


def active(record):
    binding = record.document.get("harness_binding")
    return binding if binding and binding["expires_at"] > datetime.now(UTC).timestamp() else None


def check(record, token=None, *, native_agent=False):
    binding = active(record)
    if native_agent and binding:
        raise HTTPException(423, "此工程已交给 Harness，请在 DSH 对话中继续，或先解除工程授权")
    if token:
        if not binding or not secrets.compare_digest(binding["token_hash"], hashlib.sha256(token.encode()).hexdigest()):
            raise HTTPException(409, "工程授权已失效，请重新连接；旧操作不会重放")
    elif binding:
        raise HTTPException(423, "此工程由 Harness 会话控制，当前窗口不能提交修改")
    return binding


def public(binding):
    return {key: binding[key] for key in ("id", "session_id", "expires_at")}


def conversation_label(document, session_id, title):
    origin = document.get("harness_title_origin") or (document.get("harness_binding") or {}).get("session_id") or session_id
    labels = {"harness_title_origin": origin}
    if origin == session_id and title and title.strip():
        labels["harness_session_title"] = title.strip()
    return labels


async def acquire(db, record, session_id, revision, *, session_title=None):
    if active(record):
        raise HTTPException(409, "工程已有有效授权，请先在原会话解除，或等待连接到期")
    if record.document["rustgis_native"].get("project_revision", 0) != revision:
        raise HTTPException(409, "工程版本已变化，请重新读取后授权")
    from app.native_gis import activity
    running = list(await db.scalars(select(AgentRun).where(
        AgentRun.session_id == record.id, AgentRun.status == RunStatus.RUNNING,
    )))
    if activity.pending_model(record) or any(activity.live(record, run) for run in running):
        raise HTTPException(409, "网站 Agent 仍有当前模型请求或浏览器任务，请在网站停止任务；关闭的页面请等待连接到期后重试")
    for run in running:
        activity.interrupt(run, '历史网站任务没有有效执行连接；工程已显式交给 Harness，不自动重放旧操作')
    token = secrets.token_urlsafe(32)
    binding = {"id": str(uuid.uuid4()), "session_id": session_id,
               "expires_at": datetime.now(UTC).timestamp() + TTL,
               "token_hash": hashlib.sha256(token.encode()).hexdigest()}
    # Keep the original owning conversation's label across lease release and handoff.
    labels = conversation_label(record.document, session_id, session_title)
    record.document = {**record.document, **labels, "harness_binding": binding}
    await db.commit()
    return {**public(binding), "token": token, "project_revision": revision}


async def renew(db, record, token, *, resume_revision=None, session_title=None):
    if not active(record) and resume_revision is not None:
        # A sleeping, idle window may resume only its unchanged grant. Explicit
        # release, replacement, edits and uncertain execution all fence it out.
        binding = record.document.get("harness_binding")
        if (not binding or not secrets.compare_digest(binding["token_hash"], hashlib.sha256(token.encode()).hexdigest())
                or record.document["rustgis_native"].get("project_revision", 0) != resume_revision):
            raise HTTPException(409, "连接或工程版本已变化，不能自动恢复旧授权")
        from app.native_gis import activity
        running = list(await db.scalars(select(AgentRun).where(
            AgentRun.session_id == record.id, AgentRun.status == RunStatus.RUNNING)))
        pending = await db.scalar(select(ToolRun.id).where(ToolRun.session_id == record.id,
            ToolRun.tool == "harness.browser", ToolRun.status == RunStatus.RUNNING,
            ToolRun.params["binding_id"].astext == binding["id"]).limit(1))
        if pending or activity.pending_model(record) or any(activity.live(record, run) for run in running):
            raise HTTPException(409, "工程仍有未确认执行，不能自动恢复旧授权")
    else:
        binding = check(record, token)
    binding = {**binding, "expires_at": datetime.now(UTC).timestamp() + TTL}
    labels = conversation_label(record.document, binding["session_id"], session_title)
    record.document = {**record.document, **labels, "harness_binding": binding}
    await db.commit()
    return public(binding)


async def release(db, record, token):
    binding = check(record, token)
    pending = await db.scalars(select(ToolRun).where(ToolRun.session_id == record.id,
        ToolRun.tool == "harness.browser", ToolRun.status == RunStatus.RUNNING,
        ToolRun.params["binding_id"].astext == binding["id"]))
    for run in pending:
        run.status = RunStatus.CANCELED
        run.stage = "binding_released"
        run.finished_at = datetime.now(UTC)
    record.document = {**record.document, "harness_binding": None}
    await db.commit()
    return {"released": True}


def receipt(run):
    return {"execution_id": str(run.id), "status": run.status.value, "result": run.result, "error": run.error}


async def begin(db, record, token, execution_id, revision, operation, changes_project=None):
    binding = check(record, token)
    params = {"binding_id": binding["id"], "expected_revision": revision, "operation": operation}
    if changes_project is not None:
        params["changes_project"] = changes_project
    run = await db.get(ToolRun, execution_id)
    if run:
        if run.user_id != record.user_id or run.session_id != record.id or run.tool != "harness.browser" or run.params != params:
            raise HTTPException(409, "执行编号与工程、授权或参数不一致")
        return {**receipt(run), "execute": False}
    if record.document["rustgis_native"].get("project_revision", 0) != revision:
        raise HTTPException(409, "工程版本已变化，请重新核对，不能重放旧修改")
    busy = await db.scalar(select(ToolRun.id).where(ToolRun.session_id == record.id,
        ToolRun.tool == "harness.browser", ToolRun.status == RunStatus.RUNNING,
        ToolRun.params["binding_id"].astext == binding["id"]).limit(1))
    if busy:
        raise HTTPException(409, "上一执行结果尚未确认，请先对账或取消")
    recipe = None
    if operation.get("kind") == "recipe":
        from app.native_gis import projects, recipes

        action = operation.get("action")
        if action not in {"describe", "check", "run"} or set(operation) - {
            "kind",
            "action",
            "params",
        }:
            raise HTTPException(422, "无效科研配方操作")
        if action == "describe":
            recipe = recipes.catalog()
        else:
            saved = await projects.read(db, record)
            recipe = await run_in_threadpool(
                recipes.prepare, saved["text"], operation.get("params")
            )
    baseline = None
    if (operation.get("kind") == "command" and changes_project is not False) or (
        operation.get("kind") == "recipe" and operation.get("action") == "run"
    ):
        from app.native_gis import projects
        from app.workbench.versions import retain

        saved = await projects.read(db, record)
        if not saved["text"]:
            raise HTTPException(422, "请先保存工程，再自动保留修改前版本")
        if hashlib.sha256(saved["text"].encode()).hexdigest() != saved["sha256"]:
            raise HTTPException(409, "修改前工程校验失败，未开始修改")
        title = (
            operation.get("version_name")
            or operation.get("command")
            or (recipe["id"] if recipe else "工程修改")
        )
        if not isinstance(title, str) or not title.strip() or len(title) > 160:
            raise HTTPException(422, "修改说明必须是 1–160 字的文字")
        name = (
            f"修改前 · {title.strip()[:60]} · "
            f"{datetime.now(UTC):%Y-%m-%d %H:%M:%S} UTC · {str(execution_id)[:8]}"
        )
        baseline = retain(db, record, name, revision, execution_id=execution_id)
    run = ToolRun(
        id=execution_id,
        user_id=record.user_id,
        session_id=record.id,
        request_key="harness:" + str(execution_id),
        tool="harness.browser",
        params=params,
        status=RunStatus.RUNNING,
        stage="waiting_for_browser",
        started_at=datetime.now(UTC),
        result={
            **({"baseline": baseline} if baseline else {}),
            **({"recipe": recipe} if recipe else {}),
        },
    )
    db.add(run)
    await db.commit()
    return {**receipt(run), "execute": True}


async def execution(db, record, token, execution_id):
    binding = check(record, token)
    run = await db.get(ToolRun, execution_id)
    if not run or run.session_id != record.id or run.user_id != record.user_id or run.tool != "harness.browser":
        raise HTTPException(404, "执行记录不存在")
    if run.params["binding_id"] != binding["id"]:
        raise HTTPException(409, "执行记录属于旧连接，不允许继续提交")
    return run


async def cancel(db, record, token, execution_id):
    run = await execution(db, record, token, execution_id)
    if not run.status.is_terminal:
        run.status = RunStatus.CANCELED
        run.stage = "canceled_before_commit"
        run.finished_at = datetime.now(UTC)
        await db.commit()
    return receipt(run)


async def commit(db, record, token, execution_id, text, warnings, result):
    from app.native_gis import projects

    run = await execution(db, record, token, execution_id)
    if run.status == RunStatus.SUCCEEDED:
        return receipt(run)
    if run.status != RunStatus.RUNNING:
        raise HTTPException(409, "执行已取消或结束，迟到结果不会写入工程")
    if run.params["operation"].get("kind") == "export":
        raise HTTPException(409, "导出必须提交实际文件，不能使用工程编辑回执")
    revision = run.params["expected_revision"]
    state = record.document["rustgis_native"]
    if state.get("project_revision", 0) != revision:
        raise HTTPException(409, "执行期间工程已变化，候选结果未提交")
    # Dedicated discovery/version tools never persist a browser snapshot. Native
    # restore increments geometry cache counters, even with no document edit.
    # Preserve the fixed cloud snapshot while recording the observed result.
    kind = run.params["operation"].get("kind")
    readonly = kind in {"discover", "describe", "versions", "diff", "inspect", "skill", "provenance"}
    readonly |= kind == "recipe" and run.params["operation"].get("action") != "run"
    if readonly or (kind == "command" and run.params.get("changes_project") is False):
        run.status = RunStatus.SUCCEEDED
        run.stage = "readonly_result_saved"
        run.finished_at = datetime.now(UTC)
        run.progress = 100
        if kind == "recipe":
            result = {"operation": kind, "value": run.result["recipe"]}
        run.result = {"observed": result, "project_revision": revision,
                      "project_sha256": state.get("project_sha256"),
                      "execution_location": "browser", "scientific_qa": "not_implied"}
        await db.commit()
        return receipt(run)
    digest = hashlib.sha256(projects.validate(text)).hexdigest()
    next_revision = revision + int(digest != state.get("project_sha256"))
    automatic = {}
    if baseline := run.result.get("baseline"):
        from app.workbench.project_diff import compare_snapshots

        before = await projects.read(db, record)
        if before["sha256"] != baseline["sha256"]:
            raise HTTPException(409, "修改前版本与当前基准不一致，未提交候选")
        before.update(workspace=str(record.id), version_id=baseline["id"], name=baseline["name"])
        after = {"text": text, "sha256": digest, "revision": next_revision,
                 "workspace": str(record.id), "version_id": None, "name": "本次修改结果"}
        diff = await run_in_threadpool(compare_snapshots, before, after)
        automatic = {"baseline": baseline, "diff": diff}
        if kind == "recipe":
            from app.native_gis import recipes

            report = await run_in_threadpool(
                recipes.verify, before["text"], text, run.result["recipe"], diff
            )
            imports = list(
                await db.scalars(
                    select(ToolRun)
                    .where(
                        ToolRun.session_id == record.id,
                        ToolRun.user_id == record.user_id,
                        ToolRun.status == RunStatus.SUCCEEDED,
                        ToolRun.tool == "harness.browser",
                        ToolRun.params["operation"]["command"].astext == "raster.addDem",
                    )
                    .order_by(ToolRun.finished_at.desc())
                    .limit(201)
                )
            )
            matches = [
                r
                for r in imports[:200]
                if r.result.get("observed", {}).get("value", {}).get("dem", {}).get("sha256")
                == report["recipe"]["input"]["sha256"]
            ]
            report["source_evidence"] = (
                {
                    "status": "matched_saved_import_receipt",
                    "execution_id": str(matches[0].id),
                    "dem": matches[0].result["observed"]["value"]["dem"],
                }
                if matches
                else {
                    "status": "not_recorded",
                    "import_records_checked": min(len(imports), 200),
                    "older_records_omitted": len(imports) > 200,
                }
            )
            report.update(
                schema="jwzt-scientific-reproduction/1",
                execution_id=str(run.id),
                workspace=str(record.id),
                input_project=diff["before"],
                output_project=diff["after"],
                baseline=baseline,
                finished_at=datetime.now(UTC).isoformat(),
            )
            automatic["provenance"] = report
            automatic["provenance_url"] = (
                f"/jwzt/api/gis/workspaces/{record.id}/scientific-recipes/{run.id}/report"
            )
            result = {
                "operation": "recipe",
                "value": {
                    "recipe": report["recipe"]["id"],
                    "output": report["output"],
                    "qa": report["qa"],
                    "limitations": report["limitations"],
                },
            }

    run.status = RunStatus.SUCCEEDED
    run.stage = "browser_result_saved"
    run.finished_at = datetime.now(UTC)
    run.progress = 100
    run.result = {"observed": result, "project_revision": next_revision, "project_sha256": digest,
                  "execution_location": "browser", "scientific_qa": "not_implied", **automatic}
    # Flush before the project loader's populate_existing refresh. Both receipt
    # and snapshot pointer commit in the same database transaction.
    await db.flush()
    await projects.save(db, record, text, revision, warnings, binding_token=token)
    await db.commit()  # also persists a receipt for a read-only/no-change snapshot
    return receipt(run)


async def export(db, record, token, execution_id, data, filename):
    from app.native_gis import projects

    run = await execution(db, record, token, execution_id)
    if run.status == RunStatus.SUCCEEDED:
        return receipt(run)
    if run.status != RunStatus.RUNNING or run.params["operation"].get("kind") != "export":
        raise HTTPException(409, "此执行不能提交导出，或已取消")
    revision = run.params["expected_revision"]
    asset = await projects.export_asset(db, record, data, filename, revision, binding_token=token, commit=False)
    run.status = RunStatus.SUCCEEDED
    run.stage = "browser_export_saved"
    run.progress = 100
    run.finished_at = datetime.now(UTC)
    artifact = asset.model_dump(mode="json")
    artifact.update(url=f"/jwzt/api/assets/{asset.id}/file", thumbnail_url=f"/jwzt/api/assets/{asset.id}/thumbnail?size=160")
    run.result = {"observed": {"asset": artifact}, "project_revision": revision,
                  "project_sha256": record.document["rustgis_native"]["project_sha256"],
                  "execution_location": "browser", "scientific_qa": "not_implied"}
    await db.commit()
    return receipt(run)
