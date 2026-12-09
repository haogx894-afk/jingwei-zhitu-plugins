# 经纬知图 · Jingwei Zhitu

[English](README.md) · **简体中文**　|　[快速开始](#快速开始) · [玻尔科学空间版](bohrium/README.zh-CN.md) · [DeepSeek Harness 版](dsh/README.zh-CN.md)

**在对话里做分析，在地图上改图。** 在玻尔科学空间或 DeepSeek Harness 的右栏选中一个图层，就可以问「这层像元多大？」，也可以让 Agent 算坡度、调色、排版。生成的图层和布局都留在 GIS 工作台里，想改图例或挪一下比例尺，可以直接动手。

> “我想看欧洲和地中海这一带。按各国的估算人口涂五档蓝色，旁边放个小地球，标出这张图画的是哪儿。”

![欧洲与地中海沿岸的国家人口分级设色图，颜色由浅蓝到深蓝，右侧地球标出地图范围。](docs/images/population-atlas.png)

*这张图由工作台用内置的 Natural Earth 数据实际导出。颜色表示各国估算人口，五档分界按整个 Countries 图层的分位数计算。上面这句话可以在对话里试。*

## 快速开始

**先选你在用的客户端。** 当前仓库公开的是源码。手头已有适用插件包，可按对应指南安装。公开安装包仍在准备中。[发布进度](RELEASE.md)

| 客户端 | 从哪里打开 |
| --- | --- |
| **玻尔科学空间** | 安装本地插件，进入一个**本地**会话，在右栏选择「经纬知图」。[玻尔版安装指南](bohrium/README.zh-CN.md#快速开始) |
| **DeepSeek Harness（DSH）** | 在会话右栏打开「经纬知图·本地体验」。如果同时安装了服务版，对话时说一句「用本地体验工作台」。[DSH 安装指南](dsh/README.zh-CN.md#快速开始) |

两个本地版都无需启动 Docker。对话使用客户端提供的模型，每个会话的地图工程单独保存在本机。

### 画出上面这张人口图

1. 新建会话，打开工作台。在空地图里点「**添加示例国家数据**」，选中新增的 **Countries** 图层。数据已随引擎提供。
2. 问一句「**我选的是哪一层？里面有估算人口这个字段吗？**」然后核对回答中的图层名 **Countries** 和字段名 `pop_est`。
3. 说「**按 pop_est 给国家分五档，用整个图层的分位数，从浅蓝到深蓝。地图范围放到欧洲和地中海这一带。**」在图例里能看到五个区间。想排成上图的样子，再说「用 A4 横版，加上标题、定位小地球、图例、比例尺，数据来源标 Natural Earth」。
4. 打开布局，说「**把这个版面导出成 PNG**」。玻尔在「导出记录」里下载，DSH 本地版点「下载刚导出的图」。确认状态显示已保存到本机，下次回到同一个会话就能接着改。

## 换成自己的数据

| 你手头有什么 | 可以直接这样问 |
| --- | --- |
| **行政区边界**，GeoJSON 或 Shapefile ZIP | 「这个指标最高的是哪几个区？告诉我用的字段和单位，把前三个标在图上。」 |
| **高程 GeoTIFF**，单波段，投影和高程单位都是米 | 「这层像元多大？用它算坡度，单位用度，把结果分五级上色，原来的 DEM 留着。」 |
| **准备放进论文的地图** | 「图例放到地图旁边，加个比例尺，把这个版面导出成 PDF。」 |

导入文件时，玻尔从顶部工程名称菜单选「导入数据…」，DSH 本地版点「导入数据」。地图可导出 PNG，布局还支持 PDF 和 SVG。让 Agent 改过图后，可以追问「跟修改前保存的版本比，这次动了哪些地方？」需要服务端工程、审批下载和拼接 DEM，或运行科研配方时，可选 [DSH 服务版](dsh/README.zh-CN.md#服务版)。

<details>
<summary>查看玻尔科学空间中的工作台界面</summary>

![玻尔版工作台，左边是图层列表，右边是地图，上方有 GIS 工具栏、Skill 库和导出入口。](docs/images/bohrium-workbench.webp)

</details>

## Rust 用在哪里

**GIS 引擎用 Rust 编写。** 构建时，脚本拉取固定版本的 RustGIS，应用经纬知图的补丁，再编译为 **WebAssembly**。工作台用这个引擎处理图层、渲染地图。TypeScript 和 JavaScript 把引擎接入右侧面板和 Agent 工具，Python 用于构建脚本和 DSH 服务版后端。[RustGIS 对应版本源码](https://github.com/opengeos/RustGIS/tree/6db08fe7203a54d568deeefcc21f6a7dcc38f26a) · [引擎构建脚本](dsh/scripts/build_rustgis_web.py)

**为什么 GitHub 的 Languages 里看不到 Rust？** 公开分支以补丁文件保存我们对引擎的改动，上游的 `.rs` 源文件在构建时才下载。GitHub 按仓库收录的文件统计语言。要看经纬知图改了哪些 Rust 代码，可以直接读补丁。[共用引擎补丁](dsh/patches) · [玻尔专用引擎补丁](bohrium/integrations/scix/standalone/bohrium-engine.patch)

想先验证两个宿主与工具之间的通信，可以直接运行协议测试，无需编译引擎。

```sh
git clone --single-branch --branch codex/public-source https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[安装与常见问题](docs/TROUBLESHOOTING.zh-CN.md) · [反馈问题](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [项目自有代码 Apache-2.0 许可证](LICENSE) · [第三方来源与许可](THIRD_PARTY.md)
