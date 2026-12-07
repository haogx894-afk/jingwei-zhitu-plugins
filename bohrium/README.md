# Jingwei Zhitu for Bohrium

**English** · [简体中文](README.zh-CN.md)

Version `0.1.0-beta.18.scix.13` has been used in local tasks on Bohrium desktop for macOS. Bohrium supplies the conversation identity and the plugin saves projects on your computer. You can use the workbench without a separate Jingwei Zhitu login or backend deployment.

## Install and open your first project

1. In Bohrium, open **智能体广场 → 插件 → 添加插件 → 安装本地插件** (Agent marketplace → Plugins → Add plugin → Install local plugin). Select the Bohrium package ending in `.scix.13.tgz` and check that **经纬知图** is enabled.
2. Start a task in a **local** workspace, expand the right sidebar, and select **经纬知图**. If the chat box is empty, the plugin fills in an opening request. Send it so SciMaster can open the current conversation’s map with `jwzt_connect`. If you already have a draft, append “Open Jingwei Zhitu.” In an existing conversation, you can open the workbench directly from the sidebar.
3. Import a GeoTIFF, select it in the layer list, and ask “How large is a pixel in this layer?” Check the layer name and resolution in the reply. Reopening the same local conversation restores its project.

The workbench supports local backups, named versions, PNG map exports, and PNG, PDF, or SVG layout exports.

## Build from source

The [plugin](integrations/scix/standalone) contains the panel, controller, project store, and conversation tools. The [host adapter](integrations/scix/workbench) handles conversation identity, attachments, and layout files. The [frontend entry point](frontend/src/bohrium/panel.tsx) renders the workbench. The build also reads base tools and panel code from the DSH local edition in the same checkout.

From `bohrium/`, set `WEB_HOST_DIR` to the verified base web-host directory containing its build marker. Set `BOHRIUM_WASM` to the Bohrium-specific WASM file, with the matching `rustgis-web.js` beside it. Then run:

```sh
(cd frontend && npm ci)
python3 integrations/scix/standalone/build.py ../artifacts/jwzt-workbench-0.1.0-beta.18.scix.13.tgz \
  --engine "$WEB_HOST_DIR" \
  --bohrium-wasm "$BOHRIUM_WASM"
```

The [DSH engine build script](../dsh/scripts/build_rustgis_web.py) identifies the base upstream commit and patches. Apply the [Bohrium engine patch](integrations/scix/standalone/bohrium-engine.patch) to the matching, already-patched engine source, and generate the Bohrium JS/WASM pair with wasm-bindgen 0.2.129. The packager checks the pinned hashes. A clean-machine rebuild of both engines is still pending. [Release and verification notes (Chinese)](../RELEASE.md)
