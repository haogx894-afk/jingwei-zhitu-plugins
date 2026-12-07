# Plugin development

## A compatible protocol

JwztGIS retains the upstream `plugin.json`, `.rgplugin` and ABI v1 formats rather than introducing an incompatible specification. SDK, field and ABI symbol names required for compatibility keep their technical names; they are not product branding.

## Minimal package

```text
my-analysis/
├── plugin.json
└── plugin.wasm
```

```json
{
  "id": "my-analysis",
  "name": "My analysis tool",
  "version": "0.1.0",
  "author": "Your name or team",
  "license": "MIT",
  "entry": "plugin.wasm",
  "abi": 1,
  "permissions": ["edit"],
  "commands": [
    {"id": "layer-report", "label": "Layer report", "params": "{}"}
  ]
}
```

Place `plugin.json` at the ZIP root or inside one top-level directory; use the `.rgplugin` extension. You must implement the module: this manifest alone is not an executable plugin.

| Field | Convention |
|---|---|
| id | Starts with a lowercase letter; 1–64 lowercase letters, digits and hyphens |
| runtime | `wasm` (default), `skills` or `process` |
| version | Numeric version; update both version and checksum on releases |
| minRustgisVersion | Minimum compatible engine version; do not remove it to bypass checks |
| commands | Command identifiers, labels and parameter descriptions |
| tools | Parameter schemas for layers, fields, numbers and files |
| i18n | Plugin-owned translations, for example `zh-CN` alongside English originals |
| skills | Names of packaged `skills/<name>/SKILL.md` files |

## WebAssembly SDK

Start with the [upstream Rust template](https://github.com/opengeos/rustgis-plugin-template), using the `rustgis-plugin` SDK and `wasm32-unknown-unknown` target. Host APIs read layers, features and views and submit permitted commands or output layers.

ABI v1 imports `call`, `result` and `log` from the module named `rustgis`, and exports `rustgis_alloc` and `rustgis_call`. Renaming these symbols for branding would break compatible plugins. Consult the [upstream ABI specification](https://rustgis.app/plugins/#the-abi-version-1) for full request and result formats.

## Test and distribute

Install from a file using synthetic data. Check success, failure, undo, disable and reload behaviour; verify feature counts, CRS and attributes. Request minimal permissions. Supply source links, licences, package SHA-256 and versions. Never include user data or credentials.

JwztGIS does not currently operate a public plugin submission service. Maintainers update the pinned local mirror. A modified third-party plugin may credit JwztGIS maintenance while retaining original authorship and licence obligations.
