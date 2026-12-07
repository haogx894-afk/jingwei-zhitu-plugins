# Jingwei Zhitu for DeepSeek Harness

**English** · [简体中文](README.zh-CN.md)

On macOS, choose the local edition to draw maps on your computer. Choose the service edition if your team runs a Jingwei Zhitu backend.

## Local edition

Version `0.1.0-trial.2` stores projects locally and includes the GIS engine. You can edit maps by hand or use your DSH model account to work through chat.

If you have a compatible TGZ, start DSH once to initialize its desktop profile, then quit it. From the directory containing the package, run:

```sh
dsh plugin --profile desktop add "$PWD/jwzt-dsh-workbench-local-0.1.0-trial.2.tgz"
```

Reopen DSH and select **经纬知图·本地体验** in the right sidebar. Try importing a projected elevation GeoTIFF and asking, “Calculate slope from this layer, color it in five classes, and export the map.” [Backups, export formats, and input limits (Chinese)](integrations/dsh/local-plugin/README.md)

To build the local edition, run these commands from the `dsh/` directory. You’ll need Python, Node.js and npm, Rust with the WebAssembly target, and wasm-bindgen. The engine build reuses its cache when the source and build settings match.

```sh
python3 scripts/build_rustgis_web.py
python3 integrations/dsh/build_local.py
```

The TGZ is written to `.data/dsh-local-trial/share/`. A ZIP for testers is written to its parent directory.

## Service edition

Version `0.1.0-beta.20` connects the active DSH conversation to a server-backed project. It supports saved versions and diffs, approval for network requests, and one-time approval to read a local Shapefile. The deployment includes the web app and API, PostgreSQL, and SeaweedFS.

From `dsh/`, copy `.env.example` to `.env`. Set a random hexadecimal `POSTGRES_PASSWORD`, object storage credentials, a JWT signing secret, and a model credential encryption key. Configure your model if needed. The development environment uses Python 3.13, uv, Node.js and npm, Rust, and Docker Desktop.

```sh
python3 scripts/dev.py start --no-open
python3 integrations/dsh/build.py
dsh plugin --profile desktop add "$PWD/.data/dsh-integration/package/jwzt-dsh-workbench-0.1.0-beta.20.tgz"
```

Reopen DSH, select **经纬知图** in the sidebar, sign in, and open a project. Ask “Which layers are in my current project?” to check the connection. The default API is `http://127.0.0.1:7302`. For a remote instance, set `JWZT_BACKEND_URL` in the environment that launches DSH.
