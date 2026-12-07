"""Live website execution, separate from the historical AgentRun status.

All mutations share the project row lock with Harness acquisition. A provider
request has a bounded wall-clock timeout; browser work renews a short lease.
"""
from datetime import UTC, datetime

from fastapi import HTTPException

from app.config import get_settings
from app.models.tool_run import RunStatus

BROWSER_TTL = 60
KEY = 'native_agent_activity'


def now():
    return datetime.now(UTC).timestamp()


def model_ttl():
    return get_settings().planner_timeout + 15


def live(record, turn):
    lease = record.document.get(KEY, {}).get(str(turn.id))
    if lease is None:
        # Legacy rows have no last-request heartbeat. Do not treat their ledger
        # status as a permanent lock, but protect newly admitted old requests.
        return turn.created_at.timestamp() + model_ttl() > now()
    return max(lease.get('model_until', 0), lease.get('browser_until', 0)) > now()


def pending_model(record):
    return any(v.get('model_until', 0) > now() for v in record.document.get(KEY, {}).values())


def model_in_progress(record, turn):
    return record.document.get(KEY, {}).get(str(turn.id), {}).get('model_until', 0) > now()


def update(record, turn, **changes):
    leases = dict(record.document.get(KEY, {}))
    leases[str(turn.id)] = {**leases.get(str(turn.id), {}), **changes}
    active = {k: v for k, v in leases.items() if max(v.get('model_until', 0), v.get('browser_until', 0)) > now()}
    ended = {k: v for k, v in list(leases.items()) if k not in active}
    record.document = {**record.document, KEY: {**dict(list(ended.items())[-128:]), **active}}


def interrupt(turn, reason):
    turn.status = RunStatus.CANCELED
    turn.outcome = 'native_browser_interrupted'
    turn.error = reason


async def start_model(db, turn):
    from app.native_gis import harness, service
    # Skill discovery may have pending ledger changes. Lock the project before
    # flushing those, matching browser heartbeat / Harness acquisition order.
    with db.no_autoflush:
        record = await service.load(db, turn.session_id, turn.user_id, lock=True)
        await db.refresh(turn, attribute_names=['status'])
    harness.check(record, native_agent=True)
    if turn.status == RunStatus.CANCELED:
        raise HTTPException(409, '本轮网站任务已结束或被接管，请显式开始新任务')
    update(record, turn, model_until=now() + model_ttl())
    await db.commit()


def finish_model(record, turn, browser_pending=False):
    update(record, turn, model_until=0, browser_until=now() + BROWSER_TTL if browser_pending else 0)


async def browser_state(db, record, turn, busy):
    from app.native_gis.harness import check
    if not turn or turn.session_id != record.id or turn.user_id != record.user_id:
        raise HTTPException(404, '网站任务不存在')
    if busy:
        check(record, native_agent=True)
        if turn.status == RunStatus.CANCELED:
            raise HTTPException(409, '网站任务已结束，旧窗口不能继续执行')
        if turn.status == RunStatus.RUNNING and not live(record, turn):
            interrupt(turn, '浏览器执行连接已过期；未确认结果不会自动重放')
            await db.commit()
            raise HTTPException(409, turn.error)
        if turn.status == RunStatus.RUNNING:
            update(record, turn, browser_until=now() + BROWSER_TTL)
    else:
        update(record, turn, browser_until=0)
        if turn.status == RunStatus.RUNNING:
            interrupt(turn, '浏览器已结束本轮；没有收到服务端最终回复，不能据此宣称任务成功')
    await db.commit()
    return {'status': turn.status.value}
