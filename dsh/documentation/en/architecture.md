# Runtime boundaries

## Orchestration and execution

The native GIS Agent currently orchestrates tool calls. The JwztGIS shell provides the assistant interface, accounts, history and project management. The backend proxies model requests and provides Skill reading, attachment parsing and persistence. A WebAssembly GIS engine executes map commands and analysis in the browser.

```text
User → web assistant → model proxy → model tool calls
                           ↓
                browser GIS Agent / tools
                           ↓
              maps and layouts → verification → save/export
```

## Network dependencies

Models, account/project services and remote basemaps or datasets need their respective services. Local plugin packages remove an external package-download dependency, not the plugins' remote data dependencies.

## Boundaries

The website does not execute arbitrary uploaded Python or shell scripts or launch QGIS/PyQGIS. Desktop process plugins do not run directly in the browser. Large datasets are bounded by browser memory and task duration; this is not a backend PostGIS compute cluster.
