# 经纬知图 · DSH 版

[English](README.md) · **简体中文**

在 macOS 的 DeepSeek Harness 中，个人试画地图可选本地版；已有经纬知图服务的团队可选服务版。下面的两组命令分别对应这两种安装方式。

## 本地绘图体验版

版本为 `0.1.0-trial.2`，适合把插件给其他人试用。已有适用安装包时，先启动一次 DSH 初始化 desktop 配置，再退出。在 TGZ 所在目录执行下方命令，重开 DSH 后从右栏选择「经纬知图·本地体验」。手动绘图使用本机 GIS 引擎，对话绘图使用 DSH 的模型账号。

```sh
dsh plugin --profile desktop add "$PWD/jwzt-dsh-workbench-local-0.1.0-trial.2.tgz"
```

第一次可导入米制投影的 DEM，问「用这层算坡度，分五级上色，再导成地图」。工程备份、导出格式、文件大小和联网限制见[本地版使用说明](integrations/dsh/local-plugin/README.md)。

开发者从本目录执行以下命令。引擎脚本核对现有构建标记，参数和源码一致时复用缓存。Python、Node/npm、Rust、wasm32 目标及 wasm-bindgen 是构建依赖。

```sh
python3 scripts/build_rustgis_web.py
python3 integrations/dsh/build_local.py
```

本地分享包位于 `.data/dsh-local-trial/share/`，同级目录另有面向测试者的 ZIP。

## 服务版

版本为 `0.1.0-beta.20`。插件提供宿主会话连接、工程版本和差异、联网审批，以及本地 Shapefile 的单次读取审批。Web/API、PostgreSQL 和 SeaweedFS 为独立部署的配套服务。

从源码目录 `dsh/` 复制 `.env.example` 为 `.env`，为 `POSTGRES_PASSWORD` 填入随机十六进制密码，设置对象存储凭据、JWT 签名密钥和模型加密密钥，再按需配置模型。开发环境可用 Python 3.13、uv、Node/npm、Rust 和 Docker Desktop 启动。

```sh
python3 scripts/dev.py start --no-open
python3 integrations/dsh/build.py
dsh plugin --profile desktop add "$PWD/.data/dsh-integration/package/jwzt-dsh-workbench-0.1.0-beta.20.tgz"
```

重开 DSH，在右栏选「经纬知图」，登录并打开工程。默认 API 位于 `http://127.0.0.1:7302`。使用远程实例时，为启动 DSH 的进程设置 `JWZT_BACKEND_URL`。如果要验证宿主连接，可以先问「读一下当前工程，都有哪些图层？」。
