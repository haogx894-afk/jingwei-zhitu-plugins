# 经纬知图

[English](README.md) · **简体中文**

经纬知图是放在 AI 对话右侧的 GIS 工作台。你可以在地图上选中图层，问「这层像元有多大？」，也可以让 Agent 用已有的高程数据计算坡度、分级设色，再把地图导出为 PNG。操作结果显示在同一张地图上，你可以继续手动调整图例和版式。

![玻尔科学空间中的经纬知图工作台，左侧为图层列表，右侧为地图，上方为工具栏](docs/images/bohrium-workbench.webp)

*玻尔版刚打开的工作台。点击「添加数据」即可载入第一个图层。*

## 选哪个版本

| 你用的客户端 | 安装哪个插件 | 工程存在哪里 |
| --- | --- | --- |
| 玻尔科学空间桌面端 | [玻尔本地工作台](bohrium/README.zh-CN.md) | 本机，按玻尔账号和本地会话区分 |
| DeepSeek Harness，想直接试绘图 | [DSH 本地绘图体验版](dsh/README.zh-CN.md#本地绘图体验版) | 本机，按 DSH 会话区分 |
| DeepSeek Harness，需要服务端工程、审批下载 DEM 或科研配方 | [DSH 服务版](dsh/README.zh-CN.md#服务版) | 自行部署的经纬知图服务 |

两个本地版都内置 RustGIS 引擎，使用者无需启动 Docker。当前提供两个宿主版本的源码和构建说明。可直接安装的下载包仍在准备中。[发布进度](RELEASE.md)

## 第一次画一张坡度图

准备一张以米为高程单位、采用米制投影的单波段 DEM（GeoTIFF）。只想看数据时，做到第二步即可。

1. 在当前会话的右栏打开经纬知图，点击「导入数据」，选择 GeoTIFF，再在图层列表中选中它。
2. 在对话里问：「看看我选的这层，像元有多大，用的什么坐标系？」核对回复中的图层名、分辨率和单位。
3. 接着说：「用这层算坡度，单位用度，分五级上色，把原始高程层留着。」完成后，图层列表里应能分别看到原始 DEM 和坡度图层。
4. 调整地图视野，再说：「把当前地图导出成 PNG。」需要排版时，可先在布局中安排图例、比例尺和指北针，再导出版面。

## 开发与验证

DSH 和玻尔的目录各自保留经过适配的宿主接口。基础引擎补丁由两版共用，玻尔还有专用的面板和引擎补丁。[DSH 源码与构建](dsh/README.zh-CN.md) · [玻尔源码与构建](bohrium/README.zh-CN.md)

在仓库根目录运行协议测试即可检查会话隔离、命令执行等行为。以下命令无需桌面客户端，也不会编译 GIS 引擎。

```sh
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs
node --test bohrium/integrations/scix/standalone/*.test.mjs
```

## 许可证

两版插件的自有代码采用 [Apache License 2.0](LICENSE)。RustGIS、字体、其他第三方材料及承继代码的授权范围见[来源与许可](THIRD_PARTY.md)。
