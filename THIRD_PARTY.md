# 来源与许可

| 材料 | 仓库中的位置或处理方式 | 许可与出处 |
| --- | --- | --- |
| RustGIS 浏览器引擎、中文词表、手册改编 | 基础补丁、中文资源、构建时拉取固定上游提交 | [RustGIS](https://github.com/opengeos/RustGIS/tree/6db08fe7203a54d568deeefcc21f6a7dcc38f26a)，保留 [Apache-2.0 全文](dsh/vendor/rustgis-zh/LICENSE-RustGIS) 与[手册许可](dsh/documentation/shared/UPSTREAM-LICENSE.txt) |
| Noto Sans SC | 构建时嵌入的中文字体 | [来源记录](dsh/vendor/rustgis-zh/README.md)、[SIL OFL 1.1](dsh/vendor/rustgis-zh/OFL.txt) |
| 制图 Skill 目录 | 目录存放经纬知图编写的操作说明和各条目的来源链接 | [目录数据](dsh/backend/app/workbench/cartography_skills.json)、[生成逻辑](dsh/backend/app/workbench/cartography.py)。引用条目的原仓库各自规定其内容的许可 |
| 外部 GIS 插件目录 | 锁文件列出上游地址与校验信息，服务版可在构建时下载 | [来源清单](dsh/plugins/catalog.lock.json)。分发预装或镜像包前逐项核对所含文件及许可 |
| 前后端依赖 | 按版本锁定 | 各版本的许可证随上游发行物提供，见 [DSH 前端锁文件](dsh/frontend/package-lock.json)、[后端锁文件](dsh/backend/uv.lock) 和[玻尔前端锁文件](bohrium/frontend/package-lock.json) |

应用沿用了 [AI Picture Editor](https://github.com/haogx894-afk/ai-picture-editor/tree/5eff2e3ce61d6774621eadad2d498b45fce6fd3b) 的部分代码。该上游版本未标明根许可证。经纬知图自有代码采用 [Apache-2.0](LICENSE)，从 AI Picture Editor 承继部分的再分发授权仍待权利人确认。桌面宿主由用户另外安装。
