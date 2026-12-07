#!/usr/bin/env python3
"""Build matching Chinese/English Zensical sites into the application public tree.
Run: uv run --no-project --with-requirements documentation/requirements.txt python scripts/build_documentation.py
Then run the normal frontend build to include /manual/ in the deployed app.
"""

import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "documentation"
BUILD = ROOT / ".data/documentation-build"
OUT = ROOT / "frontend/public/manual"
PAGES = [
    ("index", "首页", "Home"),
    ("getting-started", "快速开始", "Getting started"),
    ("data", "数据与附件", "Data and attachments"),
    ("cartography", "制图与导出", "Cartography and export"),
    ("analysis", "分析数据", "Analysis"),
    ("assistant", "AI 助手", "AI assistant"),
    ("skills", "Skill", "Skills"),
    ("projects", "工程与历史", "Projects and history"),
    ("plugins", "插件", "Plugins"),
    ("plugin-catalog", "插件清单", "Plugin inventory"),
    ("plugin-development", "开发插件", "Plugin development"),
    ("architecture", "运行边界", "Runtime boundaries"),
    ("privacy", "数据与凭据", "Data and credentials"),
    ("help", "排查问题", "Troubleshooting"),
    ("credits", "来源与许可", "Credits and licences"),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    lock = json.loads((ROOT / "plugins/catalog.lock.json").read_text())
    entries = (
        lock["registry"]
        if isinstance(lock["registry"], list)
        else lock["registry"]["plugins"]
    )
    for lang, i in [("zh", 1), ("en", 2)]:
        stage = BUILD / lang
        docs = stage / "docs"
        if docs.exists():
            shutil.rmtree(docs)
        shutil.copytree(SOURCE / lang, docs, dirs_exist_ok=True)
        shutil.copytree(SOURCE / "shared", docs / "assets", dirs_exist_ok=True)
        shutil.copy(ROOT / "frontend/public/brand/icon.svg", docs / "assets/logo.svg")
        catalog = (
            "# "
            + ("插件镜像清单" if lang == "zh" else "Plugin mirror inventory")
            + "\n\n"
        )
        catalog += (
            "这份清单来自锁定的上游目录。镜像保留原作者与包内容；列出不代表全部插件已在当前引擎验收。`process` 仅适用于桌面；最低版本过高的包会被当前引擎拒绝。\n\n"
            if lang == "zh"
            else "This inventory comes from the pinned upstream catalogue. Original authors and package contents are retained. Listing does not imply acceptance testing on this engine. `process` is desktop-only; packages requiring a newer engine will be rejected.\n\n"
        )
        catalog += (
            "| ID | "
            + (
                "作者 | 运行类型 | 最低版本 | 许可证"
                if lang == "zh"
                else "Author | Runtime | Minimum version | Licence"
            )
            + " |\n|---|---|---|---|---|\n"
        )
        for e in entries:
            catalog += f"| [{e['id']}]({e['homepage']}) | {e.get('author', '')} | {e.get('runtime', 'wasm')} | {e.get('minRustgisVersion', '—')} | {e.get('license', '—')} |\n"
        catalog += "\n[registry.json](/plugins/registry.json) · [PROVENANCE.json](/plugins/PROVENANCE.json)\n"
        (docs / "plugin-catalog.md").write_text(catalog)
        nav = ",\n".join(
            "  { "
            + json.dumps(p[i], ensure_ascii=False)
            + " = "
            + json.dumps(p[0] + ".md")
            + " }"
            for p in PAGES
        )
        config = f'''# Theme/layout settings adapted from upstream zensical.toml (Apache-2.0).
[project]
site_name = "经纬知图"
site_description = "经纬知图 GIS · 科研绘图、分析与可复现工作流"
site_author = "经纬知图"
docs_dir = "docs"
site_dir = "site"
copyright = "经纬知图 · <a href='/manual/{lang}/credits/'>来源与许可 / Credits</a>"
extra_css = ["assets/extra.css"]
nav = [
{nav}
]
[project.theme]
language = "{lang}"
logo = "assets/logo.svg"
favicon = "assets/logo.svg"
features = ["content.code.copy", "navigation.indexes", "navigation.footer", "navigation.instant", "navigation.top", "navigation.tracking", "search.highlight", "search.share"]
[project.theme.icon]
repo = "fontawesome/brands/github"
[[project.theme.palette]]
scheme = "default"
primary = "deep orange"
accent = "indigo"
toggle.icon = "material/toggle-switch-off-outline"
toggle.name = "{"切换深色主题" if lang == "zh" else "Switch to dark mode"}"
[[project.theme.palette]]
scheme = "slate"
primary = "deep orange"
accent = "indigo"
toggle.icon = "material/toggle-switch"
toggle.name = "{"切换浅色主题" if lang == "zh" else "Switch to light mode"}"
[project.markdown_extensions.admonition]
[project.markdown_extensions.attr_list]
[project.markdown_extensions.md_in_html]
[project.markdown_extensions.tables]
[project.markdown_extensions.pymdownx.details]
[project.markdown_extensions.pymdownx.superfences]
[project.markdown_extensions.pymdownx.highlight]
[project.markdown_extensions.pymdownx.inlinehilite]
[project.markdown_extensions.pymdownx.tabbed]
alternate_style = true
[project.markdown_extensions.toc]
permalink = true
[[project.extra.alternate]]
name = "简体中文"
link = "/manual/zh/"
lang = "zh"
[[project.extra.alternate]]
name = "English"
link = "/manual/en/"
lang = "en"
'''
        (stage / "zensical.toml").write_text(config)
        subprocess.run(["zensical", "build", "--clean"], cwd=stage, check=True)
        # Set both head and menu alternates before the theme caches navigation targets.
        # Runtime-only href changes are too late for Zensical instant navigation.
        for page in (stage / "site").rglob("index.html"):
            slug = page.parent.relative_to(stage / "site").as_posix()
            suffix = "" if slug == "." else slug + "/"
            html = page.read_text()
            for target in ("zh", "en"):
                html = html.replace(
                    f'href="/manual/{target}/" hreflang=',
                    f'href="/manual/{target}/{suffix}" hreflang=',
                )
            page.write_text(html)
    for lang in ("zh", "en"):
        if (OUT / lang).exists():
            shutil.rmtree(OUT / lang)
        shutil.copytree(BUILD / lang / "site", OUT / lang)
    (OUT / "index.html").write_text(
        '<!doctype html><html lang="zh"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=zh/"><title>经纬知图文档</title><a href="zh/">简体中文</a> · <a href="en/">English</a></html>'
    )
    print("Built 15 pages per language at /manual/zh/ and /manual/en/")


if __name__ == "__main__":
    main()
