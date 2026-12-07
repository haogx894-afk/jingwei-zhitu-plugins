# Jingwei Zhitu (经纬知图)

**English** · [简体中文](README.zh-CN.md)

Jingwei Zhitu puts a GIS workbench beside your AI conversation in Bohrium or DeepSeek Harness. Select a raster and ask “How large is one pixel in this layer?” Or ask the agent to calculate slope from an elevation model and color the result. The new layer appears on the map, where you can adjust its style and lay out the figure for export.

![Jingwei Zhitu in Bohrium, with the GIS toolbar above the layer list and map](docs/images/bohrium-workbench.webp)

*The Bohrium workbench before the first layer is loaded. Choose 添加数据 (Add Data) to get started.*

## Choose your edition

| Where you work | Edition | Where projects are saved |
| --- | --- | --- |
| Bohrium desktop | [Bohrium local workbench](bohrium/README.md) | On your computer, separately for each Bohrium account and local conversation |
| DeepSeek Harness (DSH), for local mapmaking | [DSH local edition](dsh/README.md#local-edition) | On your computer, separately for each DSH conversation |
| DSH, for server-backed projects, DEM downloads with approval, or scientific recipes | [DSH service edition](dsh/README.md#service-edition) | In your own Jingwei Zhitu deployment |

Both local editions include the RustGIS engine and run without Docker. Source code and build instructions are available for both hosts. Downloadable installers are still in preparation. [Release notes (Chinese)](RELEASE.md)

## Make your first slope map

Start with a single-band elevation GeoTIFF in a projected coordinate system that uses meters, with elevation values also in meters.

1. Open Jingwei Zhitu in the conversation sidebar. Import your GeoTIFF and select it in the layer list.
2. Ask: **“What’s the pixel size of the selected layer, and which coordinate system does it use?”** Check the layer name and units in the reply.
3. Ask: **“Calculate slope in degrees, color it in five classes, and keep the original elevation layer.”** You should see both the elevation and slope layers in the list.
4. Set the map extent and ask: **“Export this view as a PNG.”** For a figure with a legend, scale bar, and north arrow, arrange those elements in a layout and export the layout instead.

## Development

The two editions share the base engine patches. Each has its own host adapter and frontend, and Bohrium also uses a host-specific engine patch. [DSH build guide](dsh/README.md) · [Bohrium build guide](bohrium/README.md)

Run the protocol tests from the repository root to check session isolation and command execution. These tests run without a desktop client or an engine rebuild.

```sh
node --test dsh/integrations/dsh/qa/*.test.mjs dsh/integrations/dsh/local-qa/*.test.mjs
node --test bohrium/integrations/scix/standalone/*.test.mjs
```

## License

Code owned by the Jingwei Zhitu project is licensed under [Apache License 2.0](LICENSE). RustGIS, fonts, third-party materials, and inherited code have separate terms. [Sources and licensing (Chinese)](THIRD_PARTY.md)
