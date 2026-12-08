# Jingwei Zhitu (经纬知图)

**English** · [简体中文](README.zh-CN.md)

Jingwei Zhitu puts a GIS workbench beside your AI conversation in Bohrium or DeepSeek Harness. Select a raster and ask “How large is one pixel in this layer?” Or ask the agent to calculate slope from an elevation model and color the result. The new layer appears on the map, where you can adjust its style and lay out the figure for export.

**[Quick start](#quick-start) · [Install in Bohrium](bohrium/README.md#quick-start) · [Install in DSH](dsh/README.md#quick-start) · [Troubleshooting](docs/TROUBLESHOOTING.md)**

**Release status** — This repository currently provides source code. Public installation packages have not been released. The installation steps apply once you have a compatible TGZ from a verified build. Developers can follow the edition-specific build instructions. [Release status and checks](RELEASE.md)

![Jingwei Zhitu in Bohrium, with the GIS toolbar above the layer list and map](docs/images/bohrium-workbench.webp)

*The Bohrium workbench before the first layer is loaded. Choose 添加数据 (Add Data) to get started.*

## Choose your edition

| Where you work | Edition | Where projects are saved |
| --- | --- | --- |
| Bohrium desktop | [Bohrium local workbench](bohrium/README.md) | On your computer, separately for each Bohrium account and local conversation |
| DeepSeek Harness (DSH), for local mapmaking | [DSH local edition](dsh/README.md#local-edition) | On your computer, separately for each DSH conversation |
| DSH, for server-backed projects, DEM downloads with approval, or scientific recipes | [DSH service edition](dsh/README.md#service-edition) | In your own Jingwei Zhitu deployment |

Both local editions include the RustGIS engine and run without Docker or a Jingwei Zhitu account. Conversation-based operations use your host application's model access. Bohrium also uses its own account identity to associate local projects with conversations.

## Quick start

Follow the [Bohrium installation steps](bohrium/README.md#quick-start) or the [DSH local installation steps](dsh/README.md#quick-start), then try the workflow below in a new test conversation. Keep the workbench open while the agent works.

### 1. Add a real dataset

On an empty map, click **添加示例国家数据** (Add sample countries) below the layer list. This loads the engine's bundled Natural Earth country boundaries. Select the new **Countries** layer. You can do this without downloading a dataset or calling a model.

To use your own data, open the project-name menu → **导入数据…** (Import data) in Bohrium, or click **导入数据** in DSH local. GeoJSON, GeoTIFF, and Shapefile ZIP are supported. Keep the `.shp`, `.shx`, `.dbf`, and available `.prj` files together inside the ZIP. The local import limit is 20 MiB per file.

### 2. Check what the agent can see

In Bohrium, send the following request. In DSH local, start each request with “Use the local workbench and its `jwzt_local_*` tools.”

> Look at the layer I selected. Tell me its name, feature count, coordinate system, and which numeric fields are available. Keep the map as it is.

The reply should identify **Countries** and report fields read from the layer. If the name differs, reselect the layer before proceeding.

### 3. Make a thematic map

> Make a five-class choropleth from a numeric field you just found. Use a light-to-dark blue palette and explain the field, its unit if known, and the classification method. Keep the source data.

The layer should show a five-class legend and matching colors on the map. You can adjust colors manually in **样式** (Style). The **Skill 库** (Skill library) in Bohrium and **制图技能** (Cartography skills) in DSH local provide additional workflows.

### 4. Export and reopen

> Export the current map as a PNG and tell me where the saved file is.

Download and open the actual PNG. In Bohrium, use **导出记录** (Export history), also available under **⋯**. In DSH local, use **下载刚导出的图** (Download the latest export). A figure with a legend, north arrow, and scale bar uses a layout, which can be exported as PNG, PDF, or SVG.

Confirm the workbench shows **已保存到本机** (Saved locally), then close and reopen its tab in the same conversation. The layer and styling should return. Use the project menu → **下载工程备份** (Download project backup) in Bohrium, or the button with that name in DSH local, to keep a portable `.rgis` copy.

### Next, try a slope map

Import a single-band elevation GeoTIFF in a projected coordinate system that uses meters, with elevation values also in meters. Select the DEM and send these requests one at a time, adding the DSH local prefix above when applicable.

> What's the pixel size of this layer, and which coordinate system does it use? Tell me whether it meets the conditions for slope calculation.

> The elevation values are in meters. Calculate slope in degrees, color it in five classes, and keep the original elevation layer. Report the saved version and changes.

Both the DEM and the new slope layer should appear in the layer list. The local editions process an existing DEM. Automated DEM download, mosaicking, and reprojection are part of the DSH service edition.

## What you can do

| Task | Local workbenches |
| --- | --- |
| Import and inspect | Local vector and raster files, layer attributes, coordinate systems, and raster pixel sizes |
| Create maps | Study-area maps, choropleths, categorized vector maps, styled raster maps, and slope maps from a suitable existing DEM |
| Edit figures | Layer order and visibility, labels, color ramps, classes, layouts, legends, scale bars, and north arrows |
| Export | Map PNG; layout PNG, PDF, or SVG; portable project backups |
| Keep a record | Local saves, versions before edits, and comparisons of saved project content |
| Work through chat | Discover tool parameters, inspect the current project, run GIS commands, and report saved changes |

Projects belong to the host conversation and remain on the current computer. Online data services require network access and host approval. The DSH service edition adds server-backed projects, DEM download processing, and scientific recipes. Compare the [Bohrium](bohrium/README.md) and [DSH](dsh/README.md) guides before choosing a workflow. Numerical accuracy depends on the data and method; local version diffs describe saved project changes.

## Development

Clone the public source branch, then follow your edition's build guide.

```sh
git clone --single-branch --branch codex/public-source https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
```

The two editions share the base engine patches. Each has its own host adapter and frontend, and Bohrium also uses a host-specific engine patch. [DSH build guide](dsh/README.md) · [Bohrium build guide](bohrium/README.md)

Run the protocol tests from the repository root to check session isolation and command execution. These tests run without a desktop client or an engine rebuild.

```sh
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs
node --test bohrium/integrations/scix/standalone/*.test.mjs
```

Before distributing a source snapshot or package, run the privacy checks described in [RELEASE.md](RELEASE.md). Engine binaries require a separate build, package audit, and desktop installation check.

## Get help

See [Troubleshooting](docs/TROUBLESHOOTING.md) for missing plugin entries, file imports, approvals, saving, and exports. Report a problem in [GitHub Issues](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) with the host version, plugin version, steps, and exact error. Remove credentials, personal file paths, private project names, and conversations from attachments.

## License

Code owned by the Jingwei Zhitu project is licensed under [Apache License 2.0](LICENSE). RustGIS, fonts, third-party materials, and inherited code have separate terms. [Sources and licensing (Chinese)](THIRD_PARTY.md)
