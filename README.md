# Jingwei Zhitu · 经纬知图

**An editable GIS workbench for Bohrium and DeepSeek Harness.** Select a layer and ask “How big is a pixel here?” With two dates of satellite imagery, you can also ask where vegetation changed. The result stays in your map as a layer you can inspect, style, and export.

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Beijing maps (PDF)](docs/examples/beijing-sentinel-maps.pdf) · [Inside the workbench](#inside-the-workbench)

[![Vegetation around Beijing Olympic Forest Park on 7 April and 15 August 2023, followed by a map of the difference.](docs/images/beijing-olympic-forest-ndvi.png)](docs/images/beijing-olympic-forest-ndvi.png)

**Beijing Olympic Forest Park, spring to summer.** The workbench calculated the normalized difference vegetation index (NDVI) for two Sentinel-2A scenes on a 10 m grid. The evaluation figure places the April and August rasters on the same color scale. In the third panel, teal marks an increase and brown a decrease. The comparison uses the 48,881 pixels with valid observations on both dates.

Contains modified Copernicus Sentinel data (2023). [October satellite image](#beijing-in-true-color) · [Both maps as a PDF](docs/examples/beijing-sentinel-maps.pdf)

## Quick start

**Try this with your own imagery.** With two aligned, cloud-masked red and near-infrared reflectance layers open, ask “Show me the vegetation index for each date, then where it went up or down. Keep all three layers.” For a first map with bundled data, try the country example below.

**Want to run it?** The public release currently contains source. On macOS you can build the DSH local edition. Packaging for Bohrium requires verified engine files. If you already have a compatible package, follow the install link for your app. [Release status](RELEASE.md)

| Desktop app | Open the workbench | Setup |
| --- | --- | --- |
| **Bohrium** | In a local workspace, choose **经纬知图** in the right sidebar. On a new task, send the opening request the plugin prepares. | [Install](bohrium/README.md#quick-start) · [Build prerequisites](bohrium/README.md#build-from-source) |
| **DeepSeek Harness (DSH)** | Open **经纬知图·本地体验** in the conversation sidebar. If you also installed the service edition, start requests with “Use the local workbench.” | [Install](dsh/README.md#quick-start) · [Build from source](dsh/README.md#local-edition) |

Both local editions use your desktop app’s chat model and save each conversation’s project on your computer. They run without Docker. Choose the [DSH service edition](dsh/README.md#service-edition) if you want to sign in to a backend that you or your team hosts.

### Make the population map

On an empty map, click **添加示例国家数据** (Add sample countries). Click **Countries** in the layer list, keep the workbench open, and send this in the same chat.

> Use the population estimate (pop_est) to color all the countries in five shades of blue, with roughly the same number of countries in each group. Then zoom to Europe and the Mediterranean. Give me an A4 landscape layout with a title, a legend, a scale bar, and a small globe showing the area. Credit Natural Earth.

Check the legend against the [population map PDF](docs/examples/population-atlas.pdf). The field is `pop_est`, and the darkest class starts at about **39.3 million people**. Try one edit by hand, such as moving the legend. Then ask **“Export this layout as a PDF.”** Open the file from **导出记录** in Bohrium or **下载刚导出的图** in DSH local. You can reopen the saved project in the same conversation.

## Inside the workbench

| What you have | What to try |
| --- | --- |
| A single-band elevation GeoTIFF on a projected grid, with horizontal and vertical units in meters | Select the layer and ask “How wide is a pixel here?” Then ask “Calculate slope in degrees. Keep the elevation layer and color the new slope layer in five classes.” |
| District boundaries and an attribute you want to map | Import a GeoJSON or zipped Shapefile. Ask “Which numeric fields can I map?” Pick one, request a graduated color scheme, then inspect a district on the map. |
| A figure you are revising | Ask “What changed since the version saved before your last edit?” Compare the saved versions, adjust the layout, and export it as PNG, PDF, or SVG. A map without a page layout exports as PNG. |

### Beijing in true color

The workbench exported this view of Sentinel-2A tile 50TMK, acquired on 24 October 2023. It covers a wider area of Beijing than the forest-park study.

<a href="docs/images/beijing-sentinel-true-color.png"><img src="docs/images/beijing-sentinel-true-color.png" width="350" alt="True-color satellite preview of Beijing, with urban streets, hills to the west, and a scale bar."></a>

<details>
<summary>See the workbench in Bohrium</summary>

[![The Bohrium workbench with the GIS toolbar, layer list, map canvas, Skill library and figure export controls.](docs/images/bohrium-workbench.webp)](docs/images/bohrium-workbench.webp)

</details>

To import your files, open the project-name menu and choose **导入数据…** in Bohrium, or click **导入数据** in DSH local. The DSH service edition also supports approved DEM downloads, tile mosaicking, and a slope workflow that checks calculated values against individual pixels.

## Development

To run the conversation and plugin protocol tests without building the GIS engine, use Node.js 22.12 or later.

```sh
git clone https://github.com/haogx894-afk/jingwei-zhitu-plugins.git
cd jingwei-zhitu-plugins
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs bohrium/integrations/scix/standalone/*.test.mjs
```

[Troubleshooting](docs/TROUBLESHOOTING.md) · [Report an issue](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues) · [Project license (Apache-2.0)](LICENSE) · [Third-party notices](THIRD_PARTY.md)
