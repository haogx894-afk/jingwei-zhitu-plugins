#!/usr/bin/env python3
"""Build the local-only DSH plugin without credentials, fixtures or service code."""
import hashlib
import json
import shutil
import subprocess
import tarfile
import zipfile
from pathlib import Path

from build_skills import bundle_skills

ROOT = Path(__file__).resolve().parents[2]
PLUGIN = ROOT / 'integrations/dsh/local-plugin'
ENGINE = ROOT / '.data/rustgis-native/web-host'
OUT = ROOT / '.data/dsh-local-trial/share'

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    marker = json.loads((ENGINE / '.host-build.json').read_text())
    patches = {
        'patch_sha256': 'patches/rustgis-host.patch',
        'harness_patch_sha256': 'patches/rustgis-harness.patch',
        'render_qa_patch_sha256': 'patches/rustgis-render-qa.patch',
    }
    for key, file in patches.items():
        if marker.get(key) != sha(ROOT / file):
            raise SystemExit('引擎补丁不匹配，请先运行 python3 scripts/build_rustgis_web.py')
    if marker.get('upstream') != '6db08fe7203a54d568deeefcc21f6a7dcc38f26a':
        raise SystemExit('非固定上游版本，停止打包')
    dest = PLUGIN / 'dist/engine'
    if dest.exists(): shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for name in ['index.html', 'rustgis-web.js', 'rustgis-web_bg.wasm', 'snippets', 'brand', 'manifest.webmanifest', 'LICENSE', 'LICENSE-RustGIS', 'OFL.txt', 'THIRD-PARTY-LICENSES.txt']:
        source = ENGINE / name
        if source.is_dir(): shutil.copytree(source, dest / name)
        else: shutil.copy2(source, dest / name)
    html = (dest / 'index.html').read_text()
    html = html.replace('<head>', '<head><script src="/jwzt-local/site/engine-bridge.js"></script>')
    html = html.replace('if (!("serviceWorker" in navigator)', 'if (true || !("serviceWorker" in navigator)')
    (dest / 'index.html').write_text(html)
    build = {'upstream': marker['upstream'], **{key: marker[key] for key in patches}, 'wasm_sha256': sha(dest / 'rustgis-web_bg.wasm')}
    (dest / 'BUILD.json').write_text(json.dumps(build, indent=2) + '\n')
    for file in [*PLUGIN.glob('*.js'), *PLUGIN.glob('site/*.js')]:
        subprocess.run(['node', '--check', str(file)], check=True)
    bundle_skills(PLUGIN)
    OUT.mkdir(parents=True, exist_ok=True)
    metadata = json.loads((PLUGIN / 'package.json').read_text())
    result = subprocess.run(['npm', 'pack', '--json', '--pack-destination', str(OUT)], cwd=PLUGIN, check=True, capture_output=True, text=True)
    packed = json.loads(result.stdout)[0]
    src = OUT / packed['filename']; target = OUT / f"jwzt-dsh-workbench-local-{metadata['version']}.tgz"
    if src != target: src.replace(target)
    with tarfile.open(target) as archive:
        paths = archive.getnames()
        if 'package/dist/cartography-skills.json' not in paths:
            raise SystemExit('缺少内置制图技能')
        allowed = ['package/site/', 'package/dist/engine/']
        for name in paths:
            if name != 'package/dist/cartography-skills.json' and not any(name.startswith(p) for p in allowed) and name.count('/') > 1: raise SystemExit(f'非预期包文件: {name}')
            if any(x in name for x in ['.credentials', '.data/', 'node_modules/', '/qa/', '/test']): raise SystemExit(f'禁止分发: {name}')
    shutil.copy2(PLUGIN / 'README.md', OUT / '使用说明.md')
    shutil.copy2(ROOT / 'integrations/dsh/local-package/安装到DSH.command', OUT / '安装到DSH.command')
    shutil.copy2(ROOT / 'integrations/dsh/local-package/验收记录.md', OUT / '验收记录.md')
    included = [target, OUT / '使用说明.md', OUT / '安装到DSH.command', OUT / '验收记录.md']
    (OUT / 'SHA256SUMS.txt').write_text(''.join(f'{sha(file)}  {file.name}\n' for file in included))
    archive_path = OUT.parent / f"经纬知图-本地体验版-{metadata['version']}.zip"
    with zipfile.ZipFile(archive_path, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
        for file in [*included, OUT / 'SHA256SUMS.txt']:
            bundle.write(file, '经纬知图-本地体验版/' + file.name)
    with zipfile.ZipFile(archive_path) as bundle:
        if bundle.testzip(): raise SystemExit('ZIP 完整性检查失败')
    print(json.dumps({'share_zip': str(archive_path), 'bytes': archive_path.stat().st_size, 'sha256': sha(archive_path)}, ensure_ascii=False))
    print(json.dumps({'package': str(target), 'bytes': target.stat().st_size, 'sha256': sha(target), 'files': len(paths)}, ensure_ascii=False))

if __name__ == '__main__': main()
