# 经纬知图 · Jingwei Zhitu

**玻尔科学空间和 DeepSeek Harness 里的 GIS 制图工作台。** 点选图层，问一句「这层像元多大？」就能读到它的分辨率。手头有两期卫星影像时，也可以让助手找出哪些地方比春天更绿。结果会保存在地图里，可以点开核对、调整配色，再导出。

[English](README.md) · [快速开始](#快速开始) · [北京图集 PDF](docs/examples/beijing-sentinel-maps.pdf) · [工作台与更多画法](#工作台与更多画法)

[![北京奥林匹克森林公园周边 2023 年 4 月 7 日、8 月 15 日的植被指数，以及两期差值。](docs/images/beijing-olympic-forest-ndvi.png)](docs/images/beijing-olympic-forest-ndvi.png)

**北京奥林匹克森林公园周边，春夏两期植被变化。** 经纬知图用两景 Sentinel-2A 影像，在 10 米网格上计算归一化植被指数（NDVI）。这张验收图把工作台算出的三个图层并排展示。前两幅共用色标，右图只比较两期都有观测的 48,881 个像元，青色表示指数升高，棕色表示降低。

图中使用了经处理的 2023 年 Copernicus Sentinel 数据。 [十月真彩色影像](#北京真彩色影像) · [北京图集 PDF](docs/examples/beijing-sentinel-maps.pdf)

## 快速开始

**手里有影像，可以这样试。** 打开已经对齐、去云且含红光和近红外反射率的两期图层，再问「帮我看看两期的植被指数，哪里升了、哪里降了？两期原结果和变化图都留着。」想先用内置数据练手，可以从下面的人口图开始。

**想自己动手画图？** 目前公开的是源码。macOS 用户可以自行构建 DSH 本地版，玻尔版打包还需要经过核验的引擎文件。手头已有适用插件包，可直接按下表安装。[发布进度](RELEASE.md)

| 客户端 | 从哪里打开 | 安装与构建 |
| --- | --- | --- |
| **玻尔科学空间** | 在本地工作空间的会话右栏选「经纬知图」。如果是新任务，发送插件填好的打开指令即可。 | [安装步骤](bohrium/README.zh-CN.md#快速开始) · [打包条件](bohrium/README.zh-CN.md#源码与打包) |
| **DeepSeek Harness（DSH）** | 在会话右栏打开「经纬知图·本地体验」。如果也装了服务版，提问时先说「用本地体验工作台」。 | [安装步骤](dsh/README.zh-CN.md#快速开始) · [从源码构建](dsh/README.zh-CN.md#本地绘图体验版) |

两个本地版都使用客户端已有的对话模型，每个会话的工程单独保存在电脑上，无需 Docker。如果团队已部署经纬知图后台，或打算自己部署，可选需要登录的 [DSH 服务版](dsh/README.zh-CN.md#服务版)。

### 用内置数据画人口图

在空地图里点「**添加示例国家数据**」，再点图层列表里的 **Countries**。保持工作台打开，把下面这句话发到同一个会话里。

> 先用人口估算值 pop_est 给所有国家涂色，从浅蓝到深蓝分五档，每档的国家数尽量接近。然后把地图放大到欧洲和地中海这一带。帮我排成 A4 横版，加上标题、图例和比例尺，旁边放个小地球标出画的是哪儿。来源写 Natural Earth。

可以对着[人口图 PDF](docs/examples/population-atlas.pdf) 检查图例。用到的字段是 `pop_est`，最深的蓝色大约从 **3,930 万人**起。试着在版面里挪一下图例，再说「把这个版面导出成 PDF」。玻尔版在「**导出记录**」里取文件，DSH 本地版点「**下载刚导出的图**」。工程保存后，下次回到同一会话还能接着改。

## 工作台与更多画法

| 手头的材料 | 可以这样用 |
| --- | --- |
| 单波段高程 GeoTIFF，采用投影坐标，平面和高程单位都是米 | 点选图层，问「这张图一个像元有多宽？」再说「算一下坡度，用度表示。原高程图留着，新坡度图分五级上色。」 |
| 行政区边界和待制图的统计字段 | 导入 GeoJSON 或 Shapefile ZIP，问「这张表里哪些数值能拿来画图？」挑一个指标分级设色，再到地图上点一个区，核对它的数值。 |
| 要交稿、还在改版面的地图 | 问「跟你上次动手前保存的版本比，改了哪儿？」核对版本差异、调整版面后，可导出 PNG、PDF 或 SVG。单独导出地图用 PNG。 |

### 北京真彩色影像

2023 年 10 月 24 日的北京。工作台从 Sentinel-2A 瓦片 50TMK 导出了这张预览，能看到比森林公园样区更大范围的城区和山地。

<a href="docs/images/beijing-sentinel-true-color.png"><img src="docs/images/beijing-sentinel-true-color.png" width="350" alt="北京地区真彩色卫星预览，能辨认城区路网和西部山地，底部有比例尺。"></a>

<details>
<summary>查看玻尔科学空间中的工作台界面</summary>

[![玻尔版经纬知图的实际界面。上方是 GIS 工具栏、Skill 库和导出入口，左边是图层，右边是地图。](docs/images/bohrium-workbench.webp)](docs/images/bohrium-workbench.webp)

</details>

导入自己的文件时，玻尔版从顶部工程名称菜单选「导入数据…」，DSH 本地版点「导入数据」。DSH 服务版还支持经审批联网下载 DEM、拼接瓦片，以及按固定流程计算坡度并独立核对像元结果。

## 开发与验证

用 Node.js 22.12 或更高版本，直接运行会话与插件的通信测试，无需编译 GIS 引擎。

```sh
git clone https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[常见问题](docs/TROUBLESHOOTING.zh-CN.md) · [反馈问题](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [项目自有代码许可（Apache-2.0）](LICENSE) · [第三方来源与许可](THIRD_PARTY.md)
