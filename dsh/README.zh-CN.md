# 经纬知图 · DSH 版

[English](README.md) · **简体中文**

在 macOS 的 DeepSeek Harness 中，个人试画地图可选本地版；已有经纬知图服务的团队可选服务版。下面的两组命令分别对应这两种安装方式。

## 快速开始

第一次试用可选本地版。准备 DSH 桌面端、它的 CLI 和适用的 TGZ 插件包。已记录的兼容目标为 macOS、DSH `0.2.1-rc.5`。通过对话操作时使用 DSH 的模型账号。

**安装包状态**——当前公开仓库提供源码，公开安装包还需完成隐私检查和安装验收。准备安装包可看下方[本地源码构建](#本地绘图体验版)。[发布记录](../RELEASE.md)中的历史内部二进制需要重建后再分发。

1. 先启动一次 DSH，让它创建 desktop 配置，再退出。保持插件 TGZ 原样。在终端切换到经过核验的 TGZ 所在目录，执行：

   ```sh
   dsh plugin --profile desktop add "$PWD/jwzt-dsh-workbench-local-0.1.0-trial.2.tgz"
   ```

   找不到 `dsh` 命令时，先从 DSH 安装 CLI。本仓库构建出的测试者 ZIP 也附有「**安装到DSH.command**」，解压整个 ZIP、退出 DSH 后可运行它。

2. 重开 DSH，新建测试会话，在右栏打开「**经纬知图·本地体验**」。等待地图出现，状态显示「**已保存到本机**」。
3. 空地图点「**添加示例国家数据**」，选中 **Countries**，发送：

   > 用本地体验工作台和 jwzt_local_* 工具。看看我选的这层，读一下名字、要素数、坐标系和数值字段，先保持地图原样。

4. 接着按[第一次设色与导出](../README.zh-CN.md#用内置数据画人口图)操作，每条指令仍加上本地工具说明。保持工作台打开，导出后点击「**下载刚导出的图**」，打开 PDF 核对 A4 横版布局。
5. 点「**保存**」，确认已保存。在同一会话重开工作台，检查地图是否恢复。点「**下载工程备份**」可另存 `.rgis`。

服务版的右栏入口叫「**经纬知图**」。两版同时安装时，用带「本地体验」的入口和 `jwzt_local_*` 工具操作本机工程。[常见问题](../docs/TROUBLESHOOTING.zh-CN.md)

## 本地绘图体验版

版本为 `0.1.0-trial.2`，手动绘图使用本机 GIS 引擎，对话绘图使用 DSH 的模型账号。

点击「导入数据」载入文件，「保存」保存工程，「打开工程备份」载入 `.rgis`。单个数据导入文件上限 20 MiB。地图导出 PNG，布局导出 PNG/PDF/SVG。能执行哪些分析，取决于数据内容和坐标系。[本地版详细使用说明](integrations/dsh/local-plugin/README.md)

开发者从本目录执行以下命令。需要 Python 3.13、Git、curl、Node/npm、Rust 1.90+ 与 rustup，以及 **0.2.129** 版 wasm-bindgen。下载源码和依赖需要网络。引擎脚本会添加 wasm32 目标和 LLVM 工具，缺少 wasm-bindgen 时会安装；已安装其他版本时需要先更换。引擎脚本核对构建标记，参数和源码一致时复用缓存。

```sh
python3 scripts/build_rustgis_web.py
python3 integrations/dsh/build_local.py
```

TGZ 位于 `.data/dsh-local-trial/share/`，上一级目录另有附安装脚本与校验和的测试者 ZIP。公开分发前，按[发布记录](../RELEASE.md)完成路径映射和安装包检查。

## 服务版

版本为 `0.1.0-beta.20`。插件提供宿主会话连接、工程版本和差异、联网审批，以及本地 Shapefile 的单次读取审批。Web/API、PostgreSQL 和 SeaweedFS 为独立部署的配套服务。

从源码目录 `dsh/` 复制 `.env.example` 为 `.env`，为 `POSTGRES_PASSWORD` 填入随机十六进制密码，设置对象存储凭据、`JWT_SECRET` 和 `MODEL_CREDENTIAL_KEY`。示例文件附有模型加密密钥的生成命令。用 `ADMIN_PASSWORD` 设置管理员密码，再按需配置模型。开发环境需要 Python 3.13、uv、Node.js 22.12+、npm、Rust 和 Docker Desktop。全新检出尚无引擎时，先运行 `python3 scripts/build_rustgis_web.py` 构建基础引擎。

```sh
python3 scripts/dev.py start --no-open
python3 integrations/dsh/build.py
dsh plugin --profile desktop add "$PWD/.data/dsh-integration/package/jwzt-dsh-workbench-0.1.0-beta.20.tgz"
```

重开 DSH，在右栏选「经纬知图」，使用配置的 `ADMIN_USERNAME`（默认 `admin`）和 `ADMIN_PASSWORD` 登录，再打开工程。默认 API 位于 `http://127.0.0.1:7302`。使用远程实例时，为启动 DSH 的进程设置 `JWZT_BACKEND_URL`。如果要验证宿主连接，可以先问「读一下当前工程，都有哪些图层？」。

在 `dsh/` 中运行 `python3 scripts/dev.py status` 查看本地开发服务状态，`python3 scripts/dev.py stop` 停止服务。升级时保留部署使用的数据库与对象存储数据。[快速开始](#快速开始)使用独立本地插件。
