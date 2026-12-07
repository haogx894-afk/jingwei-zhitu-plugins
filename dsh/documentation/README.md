# 经纬知图双语文档

沿用上游 Zensical 主题；正文按当前网页版能力编写，并非上游全部文档逐字翻译。

构建：

```sh
python scripts/mirror_gis_plugins.py
uv run --no-project --with-requirements documentation/requirements.txt python scripts/build_documentation.py
npm --prefix frontend run build
```

访问 `/manual/zh/` 与 `/manual/en/`。每种语言 15 个页面，目录名与页面 slug 必须对应；构建脚本根据锁定清单生成插件清单页。`frontend/public/manual` 与插件包是可重建产物，不入 Git；正式打包前执行以上三步。不要只上传源码就宣称站点或插件已发布。

主题外观配置和 `shared/extra.css` 改编自上游 Apache-2.0；保留 `shared/UPSTREAM-LICENSE.txt` 和页面中的来源说明。当前 Skill、插件、存储边界以源码与实测为准。新增能力同时更新中英文，不把计划写成完成。
