# 经纬知图 · Jingwei Zhitu

**玻尔科学空间和 DeepSeek Harness 里的 GIS 制图工作台。** 点选一张高程图，问一句「这层像元多大？」就能读到它的分辨率。再让助手算坡度，结果会出现在一个新图层里。你可以自己调颜色、挪图例，把满意的版面导出成图。

[English](README.md) · [快速开始](#快速开始) · [查看 PDF 样张](docs/examples/population-atlas.pdf) · [工作台与更多画法](#工作台与更多画法)

[![欧洲与地中海沿岸各国估算人口，按五档蓝色设色，配有比例尺和标出研究区的定位地球。点击查看导出的 PDF。](docs/images/population-atlas.png)](docs/examples/population-atlas.pdf)

*欧洲与地中海沿岸各国人口图，用工作台自带的 Natural Earth 国家边界和人口估算值绘制。画面取欧洲一带，五档颜色的分界按整个 Countries 图层计算。*

## 快速开始

**先看出图效果。** 打开 [PDF 样张](docs/examples/population-atlas.pdf)，可以放大检查国界、图例和文字。

**想自己动手画图？** 目前公开的是源码。macOS 用户可以自行构建 DSH 本地版，玻尔版打包还需要经过核验的引擎文件。手头已有适用插件包，可直接按下表安装。[发布进度](RELEASE.md)

| 客户端 | 从哪里打开 | 安装与构建 |
| --- | --- | --- |
| **玻尔科学空间** | 在本地工作空间的会话右栏选「经纬知图」。如果是新任务，发送插件填好的打开指令即可。 | [安装步骤](bohrium/README.zh-CN.md#快速开始) · [打包条件](bohrium/README.zh-CN.md#源码与打包) |
| **DeepSeek Harness（DSH）** | 在会话右栏打开「经纬知图·本地体验」。如果也装了服务版，提问时先说「用本地体验工作台」。 | [安装步骤](dsh/README.zh-CN.md#快速开始) · [从源码构建](dsh/README.zh-CN.md#本地绘图体验版) |

两个本地版都使用客户端已有的对话模型，每个会话的工程单独保存在电脑上，无需 Docker。如果团队已部署经纬知图后台，或打算自己部署，可选需要登录的 [DSH 服务版](dsh/README.zh-CN.md#服务版)。

### 画出上面这张人口图

在空地图里点「**添加示例国家数据**」，再点图层列表里的 **Countries**。保持工作台打开，把下面这句话发到同一个会话里。

> 先用人口估算值 pop_est 给所有国家涂色，从浅蓝到深蓝分五档，每档的国家数尽量接近。然后把地图放大到欧洲和地中海这一带。帮我排成 A4 横版，加上标题、图例和比例尺，旁边放个小地球标出画的是哪儿。来源写 Natural Earth。

可以对着样张检查图例。用到的字段是 `pop_est`，最深的蓝色大约从 **3,930 万人**起。试着在版面里挪一下图例，再说「把这个版面导出成 PDF」。玻尔版在「**导出记录**」里取文件，DSH 本地版点「**下载刚导出的图**」。工程保存后，下次回到同一会话还能接着改。

## 工作台与更多画法

| 手头的材料 | 可以这样用 |
| --- | --- |
| 单波段高程 GeoTIFF，采用投影坐标，平面和高程单位都是米 | 点选图层，问「这张图一个像元有多宽？」再说「算一下坡度，用度表示。原高程图留着，新坡度图分五级上色。」 |
| 行政区边界和待制图的统计字段 | 导入 GeoJSON 或 Shapefile ZIP，问「这张表里哪些数值能拿来画图？」挑一个指标分级设色，再到地图上点一个区，核对它的数值。 |
| 要交稿、还在改版面的地图 | 问「跟你上次动手前保存的版本比，改了哪儿？」核对版本差异、调整版面后，可导出 PNG、PDF 或 SVG。单独导出地图用 PNG。 |

[![玻尔版经纬知图的实际界面。上方是 GIS 工具栏、Skill 库和导出入口，左边是图层，右边是地图。](docs/images/bohrium-workbench.webp)](docs/images/bohrium-workbench.webp)

导入自己的文件时，玻尔版从顶部工程名称菜单选「导入数据…」，DSH 本地版点「导入数据」。DSH 服务版还支持经审批联网下载 DEM、拼接瓦片，以及按固定流程计算坡度并独立核对像元结果。

## 开发与验证

用 Node.js 22.12 或更高版本，直接运行会话与插件的通信测试，无需编译 GIS 引擎。

```sh
git clone https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[常见问题](docs/TROUBLESHOOTING.zh-CN.md) · [反馈问题](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [项目自有代码许可（Apache-2.0）](LICENSE) · [第三方来源与许可](THIRD_PARTY.md)
