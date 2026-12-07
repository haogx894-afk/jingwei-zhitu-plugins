#!/usr/bin/env python3
"""Download a pinned plugin catalogue without changing package bytes or authors.
No plugins are installed or executed. Generated files are served at /plugins/.
"""

import argparse
import concurrent.futures
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://plugins.rustgis.app/registry.json"
LOCK = ROOT / "plugins/catalog.lock.json"


def download(url, dest, digest=None):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if (
        dest.exists()
        and digest
        and hashlib.sha256(dest.read_bytes()).hexdigest() == digest
    ):
        return
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    subprocess.run(
        [
            "curl",
            "--fail",
            "--silent",
            "--show-error",
            "--location",
            "--max-time",
            "150",
            "--retry",
            "2",
            url,
            "-o",
            str(tmp),
        ],
        check=True,
    )
    if digest and hashlib.sha256(tmp.read_bytes()).hexdigest() != digest:
        tmp.unlink()
        raise ValueError(f"{dest.name}: SHA-256 mismatch")
    tmp.replace(dest)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--refresh",
        action="store_true",
        help="Refresh the committed snapshot from upstream (review the diff).",
    )
    ap.add_argument("--output", type=Path, default=ROOT / "frontend/public/plugins")
    args = ap.parse_args()
    if args.refresh:
        raw = ROOT / ".data/plugin-mirror/registry.json"
        download(SOURCE, raw)
        block = raw.with_name("blocklist.json")
        download(urljoin(SOURCE, "blocklist.json"), block)
        payload = {
            "source": SOURCE,
            "registry": json.loads(raw.read_text()),
            "blocklist": json.loads(block.read_text()),
        }
        LOCK.parent.mkdir(exist_ok=True)
        LOCK.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    payload = json.loads(LOCK.read_text())
    registry = payload["registry"]
    entries = registry if isinstance(registry, list) else registry["plugins"]
    out = args.output
    out.mkdir(parents=True, exist_ok=True)

    def fetch(entry):
        assert re.fullmatch(r"[a-z][a-z0-9-]{0,63}", entry["id"])
        if entry.get("packages"):
            return {
                **entry,
                "packages": {
                    platform: {
                        k: v
                        for k, v in fetch(
                            {**entry, **package, "packages": None}
                        ).items()
                        if k in ("package", "sha256", "size")
                    }
                    for platform, package in entry["packages"].items()
                },
            }
        assert re.fullmatch(r"[0-9a-f]{64}", entry["sha256"])
        relative = f"packages/{entry['id']}/{entry['sha256']}.rgplugin"
        download(
            urljoin(payload["source"], entry["package"]),
            out / relative,
            entry["sha256"],
        )
        print("verified", entry["id"], entry.get("runtime", "wasm"), flush=True)
        return {**entry, "package": relative}

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        local = list(pool.map(fetch, entries))
    # Publish catalogue only after all packages passed integrity checks.
    new = local if isinstance(registry, list) else {**registry, "plugins": local}
    (out / "registry.json").write_text(
        json.dumps(new, ensure_ascii=False, indent=2) + "\n"
    )
    (out / "blocklist.json").write_text(
        json.dumps(payload["blocklist"], ensure_ascii=False, indent=2) + "\n"
    )
    (out / "PROVENANCE.json").write_text(
        json.dumps(
            {"maintainer": "经纬知图", "source": payload["source"], "entries": entries},
            ensure_ascii=False,
            indent=2,
        )
        + "\n"
    )
    print(f"OK {len(local)} packages → {out}; original authors/licenses retained")


if __name__ == "__main__":
    main()
