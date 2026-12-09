# Jingwei Zhitu for DeepSeek Harness

**English** · [简体中文](README.zh-CN.md)

On macOS, choose the local edition to draw maps on your computer. Choose the service edition if your team runs a Jingwei Zhitu backend.

## Quick start

Use the local edition for a first trial. You need DSH desktop, its CLI, and a compatible TGZ. The recorded compatibility target is macOS with DSH `0.2.1-rc.5`. Your DSH model access is used for chat operations.

**Package availability** — The public repository currently provides source code. A public installer is still pending privacy and installation checks. Follow the [local source build](#local-edition) if you are preparing a package. Historical internal binaries listed in [RELEASE.md](../RELEASE.md) require rebuilding before redistribution.

1. Start DSH once to initialize its desktop profile, then quit it. Keep the plugin TGZ intact. In a terminal, change to the folder containing the verified package and run:

   ```sh
   dsh plugin --profile desktop add "$PWD/jwzt-dsh-workbench-local-0.1.0-trial.2.tgz"
   ```

   If `dsh` is unavailable, install the CLI through DSH. A tester ZIP built by this repository also includes **安装到DSH.command**, which you can run after extracting the ZIP and quitting DSH.

2. Reopen DSH, start a test conversation, and open **经纬知图·本地体验** in the right sidebar. Wait for the GIS map and **已保存到本机** (Saved locally) status.
3. On an empty map, click **添加示例国家数据** (Add sample countries), select **Countries**, then send:

   > Use the local workbench and jwzt_local_* tools. Read the selected layer's name, feature count, coordinate system, and available numeric fields. Keep the map as it is.

4. Continue with the [first thematic map and export](../README.md#make-the-population-map), adding the same local-tool prefix to each request. Keep the workbench open. Click **下载刚导出的图** (Download the latest export) and open the PDF to check the A4 landscape layout.
5. Click **保存** (Save) and confirm the saved status. Reopen the workbench in the same conversation to check that the map returns. Click **下载工程备份** (Download project backup) to retain a portable `.rgis` file.

The service plugin has a separate sidebar entry named **经纬知图**. When both are installed, the local entry and `jwzt_local_*` tools identify the local project. [Troubleshooting](../docs/TROUBLESHOOTING.md)

## Local edition

Version `0.1.0-trial.2` stores projects locally and includes the GIS engine. You can edit maps by hand or use your DSH model account to work through chat.

Import files through **导入数据** (Import data), save with **保存**, and load a `.rgis` backup with **打开工程备份** (Open project backup). Local imports have a 20 MiB per-file limit. Map exports use PNG; layout exports support PNG, PDF, and SVG. Source data and the selected coordinate system determine which analyses are appropriate. [Detailed local guide (Chinese)](integrations/dsh/local-plugin/README.md)

To build the local edition, run these commands from the `dsh/` directory. Use Python 3.13, Git, curl, Node.js and npm, Rust 1.90+ with rustup, and wasm-bindgen **0.2.129**. Source and dependency downloads require network access. The engine script adds the WebAssembly target and LLVM tools and installs wasm-bindgen when it is missing. An existing incompatible wasm-bindgen version must be updated. The build reuses its cache when the source and build settings match.

```sh
python3 scripts/build_rustgis_web.py
python3 integrations/dsh/build_local.py
```

The TGZ is written to `.data/dsh-local-trial/share/`. A ZIP with the installation script and checksums is written to its parent directory. Before publishing the output, follow the path-remapping and package-audit requirements in [RELEASE.md](../RELEASE.md).

## Service edition

Version `0.1.0-beta.20` connects the active DSH conversation to a server-backed project. It supports saved versions and diffs, approval for network requests, and one-time approval to read a local Shapefile. The deployment includes the web app and API, PostgreSQL, and SeaweedFS.

From `dsh/`, copy `.env.example` to `.env`. Set a random hexadecimal `POSTGRES_PASSWORD`, object storage credentials, `JWT_SECRET`, and `MODEL_CREDENTIAL_KEY`. The example file contains the encryption-key generation command. Set `ADMIN_PASSWORD` for an administrator account. Configure your model if needed. The development environment uses Python 3.13, uv, Node.js 22.12+ and npm, Rust, and Docker Desktop. Build the base engine with `python3 scripts/build_rustgis_web.py` if this checkout has no engine build.

```sh
python3 scripts/dev.py start --no-open
python3 integrations/dsh/build.py
dsh plugin --profile desktop add "$PWD/.data/dsh-integration/package/jwzt-dsh-workbench-0.1.0-beta.20.tgz"
```

Reopen DSH, select **经纬知图** in the sidebar, and sign in with the configured `ADMIN_USERNAME` (default `admin`) and `ADMIN_PASSWORD`, then open a project. Ask “Which layers are in my current project?” to check the connection. The default API is `http://127.0.0.1:7302`. For a remote instance, set `JWZT_BACKEND_URL` in the environment that launches DSH.

Check or stop the local development services from `dsh/` with `python3 scripts/dev.py status` or `python3 scripts/dev.py stop`. Keep the deployment's database and object-storage data when upgrading. The [quick start](#quick-start) uses the independent local plugin.
