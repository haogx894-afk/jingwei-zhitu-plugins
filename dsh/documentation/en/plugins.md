# Plugins

Plugins extend GIS tools, commands, panels or assistant Skills. Enabled tools can appear in the tool pane, command search and plugin menus.

## Runtime types

| runtime | Purpose | Current web application |
|---|---|---|
| `wasm` | Sandboxed computation and commands | Supported, subject to minimum engine version and permissions |
| `skills` | Instruction-only assistant packages | Supported; no code execution |
| `process` | Local Python or another executable | Unsupported; downloading a package to the server does not change this |

## Install from the local catalogue

In Full GIS, open Plugins → Plugin Manager → Settings. Set the registry to **this site's origin + `/plugins/registry.json`**. Local example:

```text
http://127.0.0.1:7301/plugins/registry.json
```

Browse and choose a plugin to install, or select a `.rgplugin` with Install From File. Mirroring does not install or enable everything automatically. Existing custom registry settings remain unchanged.

See the [mirror inventory](plugin-catalog.md). Packages retain original bytes, authors, licences and SHA-256 digests. JwztGIS maintains the mirror; it does not replace third-party authorship.

## Assistant access

Enabled, compatible plugins register commands and tools that the assistant can discover and call after inspecting their parameters. Tool IDs follow `plugin:<plugin-id>/<tool-id>` and commonly run through `gp.run`. Declared plugin Skills are available while the plugin is enabled. Discoverability is not a claim that every plugin has passed JwztGIS acceptance tests; verify important outputs.

## Permissions and networking

WebAssembly plugins are sandboxed. `edit` permits project changes, `files` covers user-selected files and `network` permits network requests, subject to host enforcement. A locally mirrored network plugin still contacts external services.

The browser remembers registry installations and restores them on a subsequent visit. File-installed packages larger than 1.5 MiB last only for the current visit in this engine; prefer a local registry for persistent restoration. Desktop processes never execute in the browser.

[Develop a plugin](plugin-development.md) · [Upstream specification](https://rustgis.app/plugins/)
