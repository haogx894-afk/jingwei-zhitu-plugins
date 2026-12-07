# 经纬知图 · 玻尔科学空间版

[English](README.md) · **简体中文**

版本为 `0.1.0-beta.18.scix.13`，已在 macOS 玻尔桌面的本地任务中使用。安装后由玻尔提供会话身份，工程保存在本机。无需另行登录经纬知图或部署服务。

## 安装和首次使用

1. 在玻尔桌面打开「智能体广场 → 插件 → 添加插件 → 安装本地插件」，选择文件名以 `.scix.13.tgz` 结尾的玻尔版安装包，安装后确认「经纬知图」已启用。
2. 在**本地**工作空间新建任务，展开右栏并点「经纬知图」。空输入框会填入打开指令，发送后 SciMaster 调用 `jwzt_connect` 打开本次会话的地图。已有草稿时，在原文后补上「打开经纬知图」即可。已开始的会话可以直接从右栏打开。
3. 点击「导入数据」，选取自己的 GeoTIFF，再在图层列表点选它。问「这层像元多大？」。核对回答中的图层名和分辨率。切回同一个本地会话可继续编辑原工程。工作台支持本地备份、命名版本、地图 PNG 和布局 PNG/PDF/SVG。

## 源码与打包

[插件目录](integrations/scix/standalone) 包含面板、控制器、工程存储和会话工具；[宿主适配](integrations/scix/workbench) 负责会话身份、附件和布局文件；[前端入口](frontend/src/bohrium/panel.tsx) 负责工作台界面。工具与页面的基础源码取自同一仓库的 DSH 本地版。

有已核验的两个引擎输入时，从本目录执行以下命令。先设置两个环境变量：`WEB_HOST_DIR` 指向含构建标记的基础 web-host 目录，`BOHRIUM_WASM` 指向玻尔专用 WASM 文件，文件旁应有同版的 `rustgis-web.js`。

```sh
(cd frontend && npm ci)
python3 integrations/scix/standalone/build.py ../artifacts/jwzt-workbench-0.1.0-beta.18.scix.13.tgz \
  --engine "$WEB_HOST_DIR" \
  --bohrium-wasm "$BOHRIUM_WASM"
```

基础 web-host 的上游提交和补丁见 [DSH 引擎构建脚本](../dsh/scripts/build_rustgis_web.py)。在匹配的已打补丁源码上另行应用 [玻尔引擎补丁](integrations/scix/standalone/bohrium-engine.patch)，用 wasm-bindgen 0.2.129 生成玻尔专用 JS/WASM。打包脚本会逐项校验固定摘要。本次源码发布尚未从全新机器重建两套引擎，现有安装包的核验范围见[发布记录](../RELEASE.md)。
