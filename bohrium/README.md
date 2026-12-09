# Jingwei Zhitu for Bohrium

**English** · [简体中文](README.zh-CN.md)

Version `0.1.0-beta.18.scix.13` has been used in local tasks on Bohrium desktop for macOS. Bohrium supplies the conversation identity and the plugin saves projects on your computer. You can use the workbench without a separate Jingwei Zhitu login or backend deployment.

## Quick start

You need Bohrium desktop, a local workspace, and a compatible plugin TGZ. Desktop use has been recorded on macOS with Bohrium `0.11.3`. Sign in to Bohrium first; its identity service is used for the first account check. SciMaster chat operations also need model access through Bohrium.

**Package availability** — The public repository currently contains source code. A public TGZ is still pending the engine privacy rebuild and installation checks. The historical internal packages listed in [RELEASE.md](../RELEASE.md) are unsuitable for redistribution.

1. In Bohrium, open **智能体广场 → 插件 → 添加插件 → 安装本地插件** (Agent marketplace → Plugins → Add plugin → Install local plugin). Select the intact `jwzt-workbench-0.1.0-beta.18.scix.13.tgz` package from a verified build and check that **经纬知图** is enabled.
2. In a **local** workspace's new-task page, expand the right sidebar and choose **经纬知图**. The plugin prepares an opening request in an empty chat box. Send it. If you have an existing draft, append the request below yourself. In an existing conversation, open **经纬知图** from the sidebar's tab selector.

   > Open Jingwei Zhitu. Use jwzt_connect to connect to this conversation.

3. Wait for the GIS toolbar, layer list, map, and local-save status to appear. The project is associated with the current conversation automatically.
4. On an empty map, click **添加示例国家数据** (Add sample countries), then select **Countries**. Ask the following question and check that the reply names that layer.

   > Look at my selected layer. What's its name, how many features does it have, and which numeric fields can I map?

5. Continue with the [first thematic map and export](../README.md#make-the-population-map). Download the actual output from **导出记录** (Export history), found under **⋯** in a narrow window. Confirm the saved status, then reopen the workbench in this conversation to check that the map returns.

### Everyday controls

| Action | Location |
| --- | --- |
| Import local data | Project name at the top → **导入数据…** |
| Save or retry saving | Project-name menu → **保存状态与重试** |
| Download a `.rgis` backup | Project-name menu → **下载工程备份** |
| Load a `.rgis` backup into this conversation | Project-name menu → **打开本机备份…**, replacing the current project with the chosen backup and retaining a version of its previous state |
| Change theme or choose a workflow | **深色 / 浅色** or **Skill 库**, also available under **⋯** |
| Compare saved versions | **版本与复现**, also available under **⋯** |
| Export or download a figure | **导出图稿** / **导出记录** |

The local workbench handles file imports, vector styling, layout editing, existing-DEM slope calculation, local versions, and map PNG or layout PNG/PDF/SVG exports. Automated server-side DEM mosaicking, independent scientific recipe verification, and cross-device sync are available through other runtimes. Keep the workbench open during agent tasks. [Troubleshooting](../docs/TROUBLESHOOTING.md)

## Build from source

The [plugin](integrations/scix/standalone) contains the panel, controller, project store, and conversation tools. The [host adapter](integrations/scix/workbench) handles conversation identity, attachments, and layout files. The [frontend entry point](frontend/src/bohrium/panel.tsx) renders the workbench. The build also reads base tools and panel code from the DSH local edition in the same checkout.

Use Python 3.13 and Node.js 22.12+ with npm. Building the engine additionally requires Git, curl, Rust 1.90+, rustup, network access for source and dependencies, and wasm-bindgen **0.2.129**. Clone the entire repository so both edition directories are present.

**Current build constraint** — The packager pins the previously verified base WASM, Bohrium WASM, and accompanying JS by their exact SHA-256 values. A clean build with remapped private paths produces new hashes. A maintainer must verify that build and update the pinned values before it can produce a public package. The following packaging commands assume you already have those verified inputs.

From `bohrium/`, set `WEB_HOST_DIR` to the verified base web-host directory containing its build marker. Set `BOHRIUM_WASM` to the Bohrium-specific WASM file, with the matching `rustgis-web.js` beside it. Then run:

```sh
(cd frontend && npm ci)
python3 integrations/scix/standalone/build.py ../artifacts/jwzt-workbench-0.1.0-beta.18.scix.13.tgz \
  --engine "$WEB_HOST_DIR" \
  --bohrium-wasm "$BOHRIUM_WASM"
```

The [DSH engine build script](../dsh/scripts/build_rustgis_web.py) identifies the base upstream commit and patches. Apply the [Bohrium engine patch](integrations/scix/standalone/bohrium-engine.patch) to the matching, already-patched engine source, and generate the Bohrium JS/WASM pair with wasm-bindgen 0.2.129. The packager checks the pinned hashes. A clean-machine rebuild of both engines is still pending. [Release and verification notes (Chinese)](../RELEASE.md)
