"""Build the Bohrium standalone edition from the pinned local engine distribution."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import sys

from package_audit import audit

VERSION = '0.1.0-beta.18.scix.13'
HERE = Path(__file__).resolve().parent
DSH_ROOT = HERE.parents[3] / 'dsh'
TRIAL = DSH_ROOT / 'integrations/dsh/local-plugin'
sys.path.insert(0, str(DSH_ROOT / 'backend'))
from app.workbench.cartography import research_skills
ADAPTER = HERE.parent / 'workbench'


def skill_catalog(frontend):
    # The original workbench catalog and the additional packaged cartography workflows.
    tree = ast.parse((frontend.parent/'backend/app/workbench/skills.py').read_text())
    definitions = next(n.value for n in tree.body if isinstance(n,ast.Assign)
                       and any(isinstance(t,ast.Name) and t.id=='BUILTINS' for t in n.targets))
    catalog = [dict(skill) for skill in research_skills()]
    for skill in catalog:
        if skill['name']=='dsh-smart-charts':
            skill.update(name='map-grouped-statistics', original='Smart Charts')
            skill['content']=skill['content'].replace('[DSH Smart Charts]', '[Smart Charts]')
    for name,title,category,description,body in ast.literal_eval(definitions):
        catalog.append(dict(name=name,title=title,category=category,description=description,content=body))
    if len({s['name'] for s in catalog}) != len(catalog):
        raise ValueError('内置 Skill 重名')
    return catalog


def release_member(info):
    info.uid = info.gid = 0
    info.uname = info.gname = ''
    return info


def build(output, engine_dir, bohrium_wasm):
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        pkg = Path(tmp) / 'package'
        site = pkg / 'site'
        site.mkdir(parents=True)
        for name in ('app.js', 'engine-bridge.js'):
            shutil.copyfile(TRIAL / 'site' / name, site / name)
        shutil.copyfile(TRIAL / 'package.json', pkg / 'package.json')
        # Keep the same GIS engine revision used to save the full edition's projects.
        marker=json.loads((engine_dir/'.host-build.json').read_text())
        if marker['upstream'] != '6db08fe7203a54d568deeefcc21f6a7dcc38f26a' or hashlib.sha256((engine_dir/'rustgis-web_bg.wasm').read_bytes()).hexdigest() != 'eeddc18c0f3935703e1b6e7371e2c3a7da292ff0ca90f03749b4926cf95ae465':
            raise ValueError('GIS 引擎与已验收的工程版本不符')
        engine = pkg/'engine'
        engine.mkdir()
        for name in ('index.html','rustgis-web.js','rustgis-web_bg.wasm','snippets','brand','manifest.webmanifest','LICENSE','LICENSE-RustGIS','OFL.txt','THIRD-PARTY-LICENSES.txt'):
            source_file=engine_dir/name
            if source_file.is_dir():
                shutil.copytree(source_file,engine/name)
            else:
                shutil.copyfile(source_file,engine/name)
        wasm_hash = hashlib.sha256(bohrium_wasm.read_bytes()).hexdigest()
        if wasm_hash != '8aa9890b71070aae6d5065ea0eeff69c93e3c2197d3e242d310362a6af4392f3':
            raise ValueError('玻尔科学空间专用引擎与已核验版本不符')
        native_js=bohrium_wasm.with_name('rustgis-web.js')
        js_hash=hashlib.sha256(native_js.read_bytes()).hexdigest()
        if js_hash!='2b35b27253b2bbbafa1f09ad98a8b23021d146613fc8298d0b0887e4c805187a':
            raise ValueError('玻尔科学空间引擎与配套 JavaScript 版本不匹配')
        shutil.copyfile(native_js,engine/'rustgis-web.js')
        shutil.copyfile(bohrium_wasm,engine/'rustgis-web_bg.wasm')
        marker.update(host='玻尔科学空间', wasm_sha256=wasm_hash, js_sha256=js_hash,
                      bohrium_patch_sha256=hashlib.sha256((HERE/'bohrium-engine.patch').read_bytes()).hexdigest())
        (engine/'BUILD.json').write_text(json.dumps(marker,indent=2)+'\n')
        local_tools = pkg/'local-tools.js'
        local_tools.write_text((TRIAL/'tools.js').read_text().replace('DSH','玻尔科学空间'))
        for name in ('recovery-draft.js', 'draft-db.js', 'draft-worker.js'):
            shutil.copyfile(HERE/name,pkg/'site'/name)
        shutil.copyfile(HERE/'network-approval.js',pkg/'site/network-approval.js')
        for name in ('index.js', 'client.js', 'tools.js', 'migration.js', 'panel-connect.js', 'skill-library.js', 'README.md'):
            shutil.copyfile(HERE / name, pkg / name)
        for name in ('store.js', 'control.js'):
            shutil.copyfile(HERE / name, pkg / name)
        for name in ('scix-session.js', 'chat-attachment.js'):
            shutil.copyfile(ADAPTER / name, pkg / name)
        engine = pkg / 'engine/index.html'
        engine.write_text(engine.read_text().replace('<head>', '<head><script src="../site/engine-bridge.js"></script>',1))
        bridge = pkg / 'site/engine-bridge.js'
        bridge.write_text(bridge.read_text()+'\n'+(ADAPTER / 'layout-file.js').read_text().replace('export function','function',1)+'\ninstallLayoutFileBridge()\n')
        subprocess.run(['patch','-s','-F','0',str(pkg/'site/app.js'),str(HERE/'app.patch')],check=True)
        app = pkg/'site/app.js'
        runtime = app.read_text()
        # Replace the trial toolbar's presentation. Retain its scoped file and version operations.
        for start, end in [("click('export',", "click('history',"), ("click('versions',", "click('close',"), ("click('skills',", "window.addEventListener('message',")]:
            runtime = runtime[:runtime.index(start)] + runtime[runtime.index(end, runtime.index(start)):]
        app.write_text(runtime + (HERE/'panel-runtime.js').read_text())
        shutil.copyfile(HERE/'panel.html', pkg/'site/index.html')
        frontend = HERE.parents[2]/'frontend'
        shutil.copytree(frontend/'public/brand', pkg/'site/brand')
        subprocess.run(['npm','exec','--offline','--','vite','build','--config','vite.bohrium.mjs',
                        '--mode','bohrium-local','--outDir',str((pkg/'site').resolve())],cwd=frontend,check=True)
        catalog = skill_catalog(frontend)
        (pkg/'site/cartography-skills.json').write_text(json.dumps(catalog,ensure_ascii=False))
        meta = json.loads((pkg/'package.json').read_text())
        meta.update(name='@jwzt/dsh-workbench', version=VERSION, displayName='经纬知图',description='玻尔科学空间本机 GIS 工作台，内置引擎，按会话保存工程。')
        meta['files']=['*.js','site','engine','cordis.patch.yml','README.md']
        meta['dsh']['client']['inject'].append('@deepseek-ai/dsh-client-ui-session')
        (pkg/'package.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2)+'\n')
        (pkg/'cordis.patch.yml').write_text("- insert:\n    - id: jwzt-workbench\n      name: '@jwzt/dsh-workbench'\n")
        for file in [*pkg.glob('*.js'), *pkg.glob('site/*.js')]:
            subprocess.run(['node','--check',str(file)],check=True)
        audit(pkg)
        packed=Path(tmp)/'release.tgz'
        with tarfile.open(packed,'w:gz',compresslevel=6) as dest:
            for file in sorted(pkg.rglob('*')):
                if file.is_file(): dest.add(file,arcname='package/'+file.relative_to(pkg).as_posix(),recursive=False,filter=release_member)
        if packed.stat().st_size > 50_000_000:
            raise ValueError('超过玻尔本地插件包大小上限')
        packed.replace(output)
    return hashlib.sha256(output.read_bytes()).hexdigest()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('--engine',type=Path,required=True)
    parser.add_argument('--bohrium-wasm',type=Path,required=True,help='应用 bohrium-engine.patch 并经 wasm-bindgen 生成的引擎')
    args=parser.parse_args()
    print(build(args.output,args.engine,args.bohrium_wasm))
