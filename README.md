# Jingwei Zhitu · 经纬知图

**An editable GIS workbench for Bohrium and DeepSeek Harness.** Click an elevation layer and ask “How big is a pixel here?” Your agent reads the grid you selected. Ask it to calculate slope and the result appears as a new layer. You can change its colors, move the legend, and export the layout for print.

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Sample PDF](docs/examples/population-atlas.pdf) · [Inside the workbench](#inside-the-workbench)

[![Population estimates for Europe and the Mediterranean, with a five-class blue legend, a scale bar and a locator globe. Open the exported PDF.](docs/images/population-atlas.png)](docs/examples/population-atlas.pdf)

*Europe and the Mediterranean, drawn with the bundled Natural Earth country data. The map shows estimated population per country. The boundaries between the five color classes are calculated from the full Countries layer.*

## Quick start

**Just browsing?** Open the [sample PDF](docs/examples/population-atlas.pdf) to inspect the labels and country boundaries at full size.

**Want to run it?** The public release currently contains source. On macOS you can build the DSH local edition. Packaging for Bohrium requires verified engine files. If you already have a compatible package, follow the install link for your app. [Release status](RELEASE.md)

| Desktop app | Open the workbench | Setup |
| --- | --- | --- |
| **Bohrium** | In a local workspace, choose **经纬知图** in the right sidebar. On a new task, send the opening request the plugin prepares. | [Install](bohrium/README.md#quick-start) · [Build prerequisites](bohrium/README.md#build-from-source) |
| **DeepSeek Harness (DSH)** | Open **经纬知图·本地体验** in the conversation sidebar. If you also installed the service edition, start requests with “Use the local workbench.” | [Install](dsh/README.md#quick-start) · [Build from source](dsh/README.md#local-edition) |

Both local editions use your desktop app’s chat model and save each conversation’s project on your computer. They run without Docker. Choose the [DSH service edition](dsh/README.md#service-edition) if you want to sign in to a backend that you or your team hosts.

### Make the population map

On an empty map, click **添加示例国家数据** (Add sample countries). Click **Countries** in the layer list, keep the workbench open, and send this in the same chat.

> Use the population estimate (pop_est) to color all the countries in five shades of blue, with roughly the same number of countries in each group. Then zoom to Europe and the Mediterranean. Give me an A4 landscape layout with a title, a legend, a scale bar, and a small globe showing the area. Credit Natural Earth.

Check the legend against the example. The field is `pop_est`, and the darkest class starts at about **39.3 million people**. Try one edit by hand, such as moving the legend. Then ask **“Export this layout as a PDF.”** Open the file from **导出记录** in Bohrium or **下载刚导出的图** in DSH local. You can reopen the saved project in the same conversation.

## Inside the workbench

| What you have | What to try |
| --- | --- |
| A single-band elevation GeoTIFF on a projected grid, with horizontal and vertical units in meters | Select the layer and ask “How wide is a pixel here?” Then ask “Calculate slope in degrees. Keep the elevation layer and color the new slope layer in five classes.” |
| District boundaries and an attribute you want to map | Import a GeoJSON or zipped Shapefile. Ask “Which numeric fields can I map?” Pick one, request a graduated color scheme, then inspect a district on the map. |
| A figure you are revising | Ask “What changed since the version saved before your last edit?” Compare the saved versions, adjust the layout, and export it as PNG, PDF, or SVG. A map without a page layout exports as PNG. |

[![The Bohrium workbench with the GIS toolbar, layer list, map canvas, Skill library and figure export controls.](docs/images/bohrium-workbench.webp)](docs/images/bohrium-workbench.webp)

To import your files, open the project-name menu and choose **导入数据…** in Bohrium, or click **导入数据** in DSH local. The DSH service edition also supports approved DEM downloads, tile mosaicking, and a slope workflow that checks calculated values against individual pixels.

## Development

To run the conversation and plugin protocol tests without building the GIS engine, use Node.js 22.12 or later.

```sh
git clone https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[Troubleshooting](docs/TROUBLESHOOTING.md) · [Report an issue](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [Project license (Apache-2.0)](LICENSE) · [Third-party notices](THIRD_PARTY.md)
