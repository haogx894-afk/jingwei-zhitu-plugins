# Jingwei Zhitu · 经纬知图

**English** · [简体中文](README.zh-CN.md)　|　[Quick start](#quick-start) · [Bohrium](bohrium/README.md) · [DeepSeek Harness](dsh/README.md)

**A GIS workbench beside your AI chat.** Select a layer in Bohrium or DeepSeek Harness and ask a question about it. The agent can read its attributes, calculate a new layer, or turn the current map into a figure. You can open the legend, adjust the colors, and edit the layout yourself before exporting.

> “Show me Europe and the Mediterranean. Color each country by its estimated population, use five shades of blue, and put a locator globe beside the map.”

![Population estimates across Europe and the Mediterranean, shown in five shades of blue with a globe marking the study area.](docs/images/population-atlas.png)

*The workbench exported this layout from its bundled Natural Earth data. The colors show estimated population per country, in five quantiles calculated across the full Countries layer. The request above is an example you can try.*

## Quick start

**Choose the edition for your desktop app.** This repository currently ships source code. If you already have a compatible plugin package, follow the installation steps in the corresponding guide. Public installer downloads are pending. [Release notes](RELEASE.md)

| Desktop app | Where to start |
| --- | --- |
| **Bohrium** | Install the local plugin, open a **local** conversation, and choose **经纬知图** in the right sidebar. [Bohrium guide](bohrium/README.md#quick-start) |
| **DeepSeek Harness (DSH)** | Open **经纬知图·本地体验** in the conversation sidebar. If you also have the service edition installed, ask the agent to use the local workbench. [DSH guide](dsh/README.md#quick-start) |

Both local editions run without Docker. The host provides the chat model, and the workbench saves each conversation's project on your computer.

### Make the population map

1. In a new conversation, open the workbench. On the empty map, click **添加示例国家数据** (Add sample countries) and select **Countries**. The sample is bundled with the engine.
2. Ask **“Which layer did I select? Does it have a population estimate?”** Look for **Countries** and the field `pop_est` in the reply.
3. Ask **“Color the countries by pop_est. Use five quantiles across the whole layer and a light-to-dark blue palette. Frame Europe and the Mediterranean.”** Check the five ranges in the legend. To make a page like the example, add **“Use an A4 landscape layout with a title, locator globe, legend, scale bar, and Natural Earth credit.”**
4. With the layout open, ask **“Export this layout as a PNG.”** Open the file from **导出记录** (Bohrium) or **下载刚导出的图** (DSH local). Once the workbench shows a local save, reopen the same conversation to continue editing.

## With your own data

| Bring to the workbench | Try asking |
| --- | --- |
| **A boundary layer** in GeoJSON or Shapefile ZIP | “Which districts have the highest values? Show the field and units you used, then label the top three.” |
| **An elevation GeoTIFF** with one band, a projected CRS in meters, and elevations in meters | “How large is one pixel? Calculate slope in degrees, keep the original DEM, and color the new layer in five classes.” |
| **A map ready for a paper** | “Put the legend beside the map, add a scale bar, and export the layout as a PDF.” |

Import through the project-name menu → **导入数据…** in Bohrium or **导入数据** in DSH local. Maps export to PNG. Layouts also export to PDF and SVG. After an agent edit, ask **“What changed since the previous saved version?”** For server-managed projects, approved DEM downloads and mosaicking, or scientific recipes, see the [DSH service edition](dsh/README.md#service-edition).

<details>
<summary>See the workbench in Bohrium</summary>

![Bohrium workbench with the layer list, map canvas, GIS toolbar, Skill library, and figure export controls.](docs/images/bohrium-workbench.webp)

</details>

## How Rust fits in

The GIS engine is written in **Rust**. The build fetches a pinned revision of RustGIS, applies the Jingwei Zhitu patches, and compiles it to **WebAssembly**. This is the engine that processes layers and renders the map inside the workbench. TypeScript and JavaScript connect it to the sidebar and the agent's tools. Python supports builds and the DSH service backend. [Pinned RustGIS source](https://github.com/opengeos/RustGIS/tree/6db08fe7203a54d568deeefcc21f6a7dcc38f26a) · [Engine build](dsh/scripts/build_rustgis_web.py)

**Why doesn't Rust appear in GitHub Languages?** This checkout carries our engine changes as patch files. The upstream `.rs` files arrive during the build. GitHub counts languages from files tracked in the repository, so the sidebar shows the plugin source languages while the patches show the Rust changes. [Shared engine patches](dsh/patches) · [Bohrium engine patch](bohrium/integrations/scix/standalone/bohrium-engine.patch)

To run the host protocol tests without building the engine:

```sh
git clone --single-branch --branch codex/public-source https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[Installation and troubleshooting](docs/TROUBLESHOOTING.md) · [Report an issue](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [Apache-2.0 license for project-owned code](LICENSE) · [Third-party notices](THIRD_PARTY.md)
