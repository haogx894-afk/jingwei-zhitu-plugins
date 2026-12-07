#!/usr/bin/env python3
"""Local macOS/Linux launcher; owns only processes recorded in .data/dev."""

import argparse
import fcntl
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".data" / "dev"
STATE = RUNTIME / "processes.json"
URL = "http://127.0.0.1:7301"
COMPOSE = [
    "docker",
    "compose",
    "-f",
    str(ROOT / "docker-compose.yml"),
]
PYTHON = ROOT / "backend/.venv/bin/python"


def say(message):
    print(message, flush=True)


def fingerprint(pid):
    """PID plus start time and command protects against stale PID reuse."""
    result = subprocess.run(
        ["ps", "-p", str(pid), "-o", "lstart=,command="],
        capture_output=True,
        text=True,
        check=False,
    )
    return result.stdout.strip() if result.returncode == 0 else ""


def alive(record):
    return (
        bool(record.get("identity"))
        and fingerprint(record["pid"]) == record["identity"]
    )


def save(records):
    temp = STATE.with_suffix(".tmp")
    temp.write_text(json.dumps(records))
    temp.replace(STATE)


def load():
    if not STATE.exists():
        return {}
    try:
        records = json.loads(STATE.read_text())
        return {name: record for name, record in records.items() if alive(record)}
    except (ValueError, KeyError, TypeError):
        raise RuntimeError(
            f"运行状态损坏，请检查 {STATE}；没有停止任何进程。"
        ) from None


def run(command, cwd=ROOT, timeout=180):
    with (RUNTIME / "startup.log").open("a") as log:
        result = subprocess.run(
            [str(c) for c in command],
            cwd=cwd,
            stdout=log,
            stderr=subprocess.STDOUT,
            timeout=timeout,
            check=False,
        )
    if result.returncode:
        raise RuntimeError(
            f"{Path(command[0]).name} 执行失败，请查看 {RUNTIME / 'startup.log'}"
        )


def healthy(url, api=False):
    try:
        # Local readiness must not pass through a configured network proxy.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url, timeout=2) as response:
            return response.status == 200 and (
                not api or all(v == "ok" for v in json.load(response).values())
            )
    except (OSError, ValueError):
        return False


def require_free(port):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            raise RuntimeError(
                f"端口 {port} 已被其他启动方式占用。请先关闭旧服务再启动；不会自动结束它。"
            ) from None


def spawn(name, command, cwd, records):
    with (RUNTIME / f"{name}.log").open("a") as log:
        process = subprocess.Popen(
            [str(c) for c in command],
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    # Reap fast startup failures and record the final exec command, not the fork stub.
    time.sleep(0.15)
    identity = fingerprint(process.pid)
    if process.poll() is not None or not identity:
        raise RuntimeError(f"{name} 启动失败，请查看 {RUNTIME / (name + '.log')}")
    records[name] = {"pid": process.pid, "identity": identity, "mode": "gis"}
    save(records)


def wait_for(name, check, records, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not alive(records[name]):
            raise RuntimeError(f"{name} 已退出，请查看 {RUNTIME / (name + '.log')}")
        if check():
            return
        time.sleep(0.5)
    raise RuntimeError(f"{name} 就绪超时，请查看 {RUNTIME / (name + '.log')}")


def stop(records, names):
    for name in names:
        record = records.get(name)
        if record and alive(record):
            # Each process was spawned as a new session/group leader.
            if os.getpgid(record["pid"]) != record["pid"]:
                raise RuntimeError(f"{name} 进程组已变化，未发送停止信号。")
            os.killpg(record["pid"], signal.SIGTERM)
    deadline = time.monotonic() + 20
    while any(alive(records[n]) for n in names if n in records):
        if time.monotonic() >= deadline:
            save(records)
            raise RuntimeError("进程尚未退出，保留运行记录；稍后再执行停止。")
        time.sleep(0.2)
    for name in names:
        records.pop(name, None)
    save(records)


def start(records):
    if records and any(r.get("mode") != "gis" for r in records.values()):
        raise RuntimeError("当前服务运行模式不同。请先确认旧任务已结束，再停止服务后切换；不会自动中断任务。")
    for port, name in [(7302, "api"), (7301, "frontend")]:
        if name not in records:
            require_free(port)
    if "worker" not in records:
        processes = subprocess.check_output(["ps", "-axo", "command="], text=True)
        for command in processes.splitlines():
            if (
                command.startswith(str(ROOT / "backend/.venv/bin/"))
                and "app.worker.WorkerSettings" in command
                and "--check" not in command
            ):
                raise RuntimeError(
                    "已有本项目的手动 Worker 正在运行，请先关闭旧 Worker；不会重复启动。"
                )
    for executable in ["docker", "uv", "npm", "node"]:
        if not shutil.which(executable):
            raise RuntimeError(f"未找到 {executable}，请先安装并加入 PATH。")
    if not (ROOT / ".env").exists():
        raise RuntimeError("缺少项目根目录 .env，请先按 README 配置。")
    say("正在检查 Docker、PostgreSQL 与 SeaweedFS…")
    run(
        COMPOSE
        + ["up", "-d", "--wait", "--wait-timeout", "60", "postgres", "seaweedfs"]
    )
    # Do not update environments or run migrations underneath an already running service.
    if not records:
        say("正在检查依赖并更新数据库…")
        run([sys.executable, ROOT / "scripts/build_rustgis_web.py"], timeout=3600)
        run(
            ["uv", "sync", "--locked"],
            ROOT / "backend",
            timeout=600,
        )
        if not (ROOT / "frontend/node_modules/.bin/vite").exists():
            run(["npm", "ci"], ROOT / "frontend", timeout=600)
        run([PYTHON, "-m", "alembic", "upgrade", "head"], ROOT / "backend")
    created = []
    try:
        for name, command, cwd, check in [
            (
                "api",
                [
                    PYTHON,
                    "-m",
                    "uvicorn",
                    "app.main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "7302",
                ],
                ROOT / "backend",
                lambda: healthy("http://127.0.0.1:7302/api/health", api=True),
            ),
            (
                "frontend",
                [shutil.which("node"), ROOT / "frontend/node_modules/vite/bin/vite.js"],
                ROOT / "frontend",
                lambda: healthy(URL),
            ),
        ]:
            if name not in records:
                say(f"正在启动 {name}…")
                spawn(name, command, cwd, records)
                created.append(name)
            wait_for(name, check, records)
        # A service can fail while later services are starting.
        if not all(alive(record) for record in records.values()):
            raise RuntimeError("有服务意外退出，请查看日志并重新启动。")
    except BaseException:
        stop(records, list(reversed(created)))
        raise
    say(
        f"已启动：{URL}\n日志：{RUNTIME}\n可以关闭此终端；双击“停止科研绘图.command”停止应用。"
    )


def main():
    parser = argparse.ArgumentParser(description="科研绘图本地服务管理")
    parser.add_argument("action", choices=["start", "stop", "status"])
    parser.add_argument("--no-open", action="store_true", help="启动后不打开浏览器")
    args = parser.parse_args()
    RUNTIME.mkdir(parents=True, exist_ok=True)
    with (RUNTIME / "launcher.lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("已有启动或停止操作正在进行，请稍候。") from None
        records = load()
        if args.action == "start":
            start(records)
            if not args.no_open:
                opener = "open" if sys.platform == "darwin" else "xdg-open"
                if shutil.which(opener):
                    subprocess.run([opener, URL], check=False)
        elif args.action == "stop":
            stop(records, ["frontend", "worker", "api"])
            say("本入口管理的应用服务已停止；Docker容器和数据已保留。")
        else:
            for name in ["api", "frontend"]:
                record = records.get(name)
                say(
                    f"{name}: "
                    + (
                        f"运行中 (PID {record['pid']})"
                        if record
                        else "未由本入口启动 / 已停止"
                    )
                )
            api_ok = healthy("http://127.0.0.1:7302/api/health", api=True)
            say(f"API及存储就绪: {api_ok}；网页可访问: {healthy(URL)}")
            say(f"日志：{RUNTIME}")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
        say(f"未完成：{exc or '操作已取消'}")
        sys.exit(1)
