"""Build the pinned native UI plus the small, reviewed host adapter patch."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COMMIT = "6db08fe7203a54d568deeefcc21f6a7dcc38f26a"
BINDGEN = "0.2.129"
PATCH = ROOT / "patches/rustgis-host.patch"
HARNESS_PATCH = ROOT / "patches/rustgis-harness.patch"
RENDER_QA_PATCH = ROOT / "patches/rustgis-render-qa.patch"
FILE_IMPORT_PATCH = ROOT / "patches/rustgis-file-import.patch"
LAYOUT_PICKING_PATCH = ROOT / "patches/rustgis-layout-picking.patch"
LEGEND_BOX_PATCH = ROOT / "patches/rustgis-legend-box.patch"
ZH_ASSETS = ROOT / "vendor/rustgis-zh"
BRAND_ASSETS = ROOT / "frontend/public/brand"
BRAND_FILES = ("icon.png", "logo-white.png", "logo.svg", "favicon.svg", "favicon.ico", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "maskable-512.png")
ZH_FILES = ("NotoSansSC-Regular.otf", "zh.tsv", "OFL.txt", "LICENSE-RustGIS")


def build(destination, source=None, bindgen=None):
    destination = Path(destination).resolve()
    patches = (HARNESS_PATCH, RENDER_QA_PATCH, FILE_IMPORT_PATCH, LAYOUT_PICKING_PATCH, LEGEND_BOX_PATCH)
    stamp = {
        "upstream": COMMIT,
        "patch_sha256": hashlib.sha256(PATCH.read_bytes()).hexdigest(),
        "harness_patch_sha256": hashlib.sha256(HARNESS_PATCH.read_bytes()).hexdigest(),
        "render_qa_patch_sha256": hashlib.sha256(RENDER_QA_PATCH.read_bytes()).hexdigest(),
        "file_import_patch_sha256": hashlib.sha256(FILE_IMPORT_PATCH.read_bytes()).hexdigest(),
        "layout_picking_patch_sha256": hashlib.sha256(LAYOUT_PICKING_PATCH.read_bytes()).hexdigest(),
        "legend_box_patch_sha256": hashlib.sha256(LEGEND_BOX_PATCH.read_bytes()).hexdigest(),
        "bindgen": BINDGEN,
        "builder_sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        "brand_assets": {name: hashlib.sha256((BRAND_ASSETS / name).read_bytes()).hexdigest() for name in BRAND_FILES},
        "zh_assets": {
            name: hashlib.sha256((ZH_ASSETS / name).read_bytes()).hexdigest()
            for name in ZH_FILES
        },
    }
    marker = destination / ".host-build.json"
    if marker.is_file() and json.loads(marker.read_text()) == stamp:
        return
    work = ROOT / ".data/native-build"
    work.mkdir(parents=True, exist_ok=True)
    source = Path(source).resolve() if source else work / "source"
    if not (source / "Cargo.toml").is_file():
        archive = work / "source.tar.gz"
        with (
            urllib.request.urlopen(
                f"https://codeload.github.com/opengeos/RustGIS/tar.gz/{COMMIT}", timeout=120
            ) as response,
            archive.open("wb") as out,
        ):
            shutil.copyfileobj(response, out)
        with tarfile.open(archive) as bundle:
            with tempfile.TemporaryDirectory(dir=work) as temp:
                bundle.extractall(temp, filter="data")
                shutil.move(str(Path(temp) / f"RustGIS-{COMMIT}"), source)
    # A tar checkout nested in the application repo must be its own git work tree;
    # otherwise git apply can silently skip paths outside the parent repo's current prefix.
    if not (source / ".git").exists():
        subprocess.run(["git", "init", "--quiet", str(source)], check=True)
    # Undo dependent patches in reverse order so the same checkout can be rebuilt.
    for patch in reversed(patches):
        applied = subprocess.run(["git", "apply", "--reverse", "--check", str(patch)], cwd=source, capture_output=True)
        if applied.returncode == 0:
            subprocess.run(["git", "apply", "--reverse", str(patch)], cwd=source, check=True)
    # Idempotently apply only the checked-in patch. An incompatible source fails explicitly.
    check = subprocess.run(["git", "apply", "--check", str(PATCH)], cwd=source, capture_output=True)
    if check.returncode == 0:
        subprocess.run(["git", "apply", str(PATCH)], cwd=source, check=True)
    else:
        subprocess.run(["git", "apply", "--reverse", "--check", str(PATCH)], cwd=source, check=True)
    for patch in patches:
        subprocess.run(["git", "apply", str(patch)], cwd=source, check=True)
    # These assets are committed with the application; runtime startup never fetches them.
    font_dir = source / "crates/ui-egui/assets"
    font_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ZH_ASSETS / "NotoSansSC-Regular.otf", font_dir / "NotoSansSC-Regular.otf")
    shutil.copyfile(ZH_ASSETS / "zh.tsv", source / "crates/ui-egui/src/i18n/zh.tsv")
    shutil.copyfile(BRAND_ASSETS / "icon.png", font_dir / "jwzt-icon.png")
    shutil.copyfile(BRAND_ASSETS / "logo-white.png", font_dir / "jwzt-logo-white.png")
    cargo = shutil.which("cargo") or str(Path.home() / ".cargo/bin/cargo")
    rustup = shutil.which("rustup") or str(Path.home() / ".cargo/bin/rustup")
    if not Path(cargo).is_file():
        raise RuntimeError("Install Rust via rustup, then rerun scripts/build_rustgis_web.py")
    subprocess.run([rustup, "target", "add", "wasm32-unknown-unknown"], check=True)
    # Apple's ar/ranlib silently drops WASM objects. Use the matching LLVM tools everywhere.
    subprocess.run([rustup, "component", "add", "llvm-tools-preview"], check=True)
    rustc = str(Path(cargo).with_name("rustc"))
    sysroot = Path(subprocess.check_output([rustc, "--print", "sysroot"], text=True).strip())
    host = next(
        line.split(": ", 1)[1]
        for line in subprocess.check_output([rustc, "-vV"], text=True).splitlines()
        if line.startswith("host: ")
    )
    llvm_ar = sysroot / "lib/rustlib" / host / "bin/llvm-ar"
    if not llvm_ar.is_file():
        raise RuntimeError("Missing LLVM archiver after installing llvm-tools-preview")
    ranlib = work / "llvm-ranlib"
    if ranlib.is_symlink():
        ranlib.unlink()
    if not ranlib.exists():
        ranlib.symlink_to(llvm_ar)
    build_env = {
        **os.environ,
        "AR_wasm32_unknown_unknown": str(llvm_ar),
        "RANLIB_wasm32_unknown_unknown": str(ranlib),
    }

    subprocess.run(
        [
            cargo,
            "build",
            "--locked",
            "--release",
            "--target",
            "wasm32-unknown-unknown",
            "-p",
            "rustgis-web",
        ],
        cwd=source,
        check=True,
        env=build_env,
    )
    bindgen = (
        bindgen
        or shutil.which("wasm-bindgen")
        or (str(work / "bin/wasm-bindgen") if (work / "bin/wasm-bindgen").is_file() else None)
        or str(Path.home() / ".cargo/bin/wasm-bindgen")
    )
    if not Path(bindgen).is_file():
        subprocess.run(
            [cargo, "install", "wasm-bindgen-cli", "--version", BINDGEN, "--locked"], check=True
        )
    version = subprocess.check_output([str(bindgen), "--version"], text=True).strip()
    if version != f"wasm-bindgen {BINDGEN}":
        raise RuntimeError(f"Expected wasm-bindgen {BINDGEN}, got {version}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        stage = Path(temp) / "web"
        subprocess.run(
            [
                str(bindgen),
                "--target",
                "web",
                "--out-dir",
                str(stage),
                "--out-name",
                "rustgis-web",
                str(source / "target/wasm32-unknown-unknown/release/rustgis-web.wasm"),
            ],
            check=True,
        )
        html = (source / "apps/rustgis-web/index.html").read_text()
        html = re.sub(r"<link\b[^>]*data-trunk[^>]*>", "", html)
        html = html.replace('lang="en"', 'lang="zh-CN"')
        html = html.replace('Loading RustGIS&hellip;', '正在加载经纬知图…')
        html = html.replace('<img src="https://assets.rustgis.app/images/logo.svg" alt="">', '<img src="./brand/logo.svg" alt="经纬知图" style="width:238px;height:auto">')
        html = html.replace('<title>RustGIS</title>', '<title>经纬知图</title>').replace('content="RustGIS"', 'content="经纬知图"')
        html = html.replace('https://assets.rustgis.app/images/favicon.png', './brand/favicon.ico')
        html = re.sub(r'https://assets\.rustgis\.app/images/(?:apple-touch-icon|icon-192)\.png', './brand/apple-touch-icon.png', html)
        html = html.replace('A new version of RustGIS is available.', '经纬知图有可用更新。')
        html = html.replace('>Reload</button>', '>重新加载</button>')
        html = html.replace(
            "</head>",
            '<script type="module">import init from "./rustgis-web.js";'
            " await init();</script></head>",
        )
        (stage / "index.html").write_text(html)
        for name in ["manifest.webmanifest", "oauth-callback.html"]:
            shutil.copyfile(source / "apps/rustgis-web" / name, stage / name)
        brand_dir = stage / "brand"
        brand_dir.mkdir()
        for name in BRAND_FILES:
            shutil.copyfile(BRAND_ASSETS / name, brand_dir / name)
        manifest_path = stage / "manifest.webmanifest"
        manifest = json.loads(manifest_path.read_text())
        manifest.update(name="经纬知图", short_name="经纬知图", lang="zh-CN", description="面向测绘与地理信息科研的 GIS 分析与制图工作台")
        manifest["icons"] = [
            {"src":f"./brand/icon-{size}.png", "sizes":f"{size}x{size}", "type":"image/png"} for size in (192, 512)
        ] + [{"src":"./brand/maskable-512.png", "sizes":"512x512", "type":"image/png", "purpose":"maskable"}]
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False))
        for name in ["LICENSE", "THIRD-PARTY-LICENSES.txt"]:
            shutil.copyfile(source / name, stage / name)
        for name in ("OFL.txt", "LICENSE-RustGIS"):
            shutil.copyfile(ZH_ASSETS / name, stage / name)
        (stage / ".host-build.json").write_text(json.dumps(stamp, sort_keys=True))
        if destination.exists():
            old = destination.with_name(destination.name + ".previous")
            if old.exists():
                shutil.rmtree(old)
            destination.rename(old)
        stage.rename(destination)
    print("RustGIS native host build installed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--destination", default=ROOT / ".data/rustgis-native/web-host")
    parser.add_argument("--source")
    parser.add_argument("--bindgen")
    args = parser.parse_args()
    build(args.destination, args.source, args.bindgen)
