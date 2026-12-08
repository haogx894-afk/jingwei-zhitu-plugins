# Troubleshooting

**English** · [简体中文](TROUBLESHOOTING.zh-CN.md) · [Back to the quick start](../README.md#quick-start)

## Where is the download?

The public repository currently provides source code. Public TGZ installers are pending the engine privacy rebuild and installation checks. The installation commands in the guides assume a compatible package from a verified build. See the [Bohrium build guide](../bohrium/README.md#build-from-source), [DSH build guide](../dsh/README.md#local-edition), and [release status](../RELEASE.md).

## Does the plugin need Docker or a server?

| Edition | What must run |
| --- | --- |
| Bohrium local | Bohrium desktop and the plugin's bundled engine |
| DSH local | DSH desktop and the plugin's bundled engine |
| DSH service | DSH plus your Jingwei Zhitu API, web app, database, and object storage |

The local editions save projects on the current computer. Bohrium's own account service is needed for the first identity check, and chat tasks use the host's model access. Online basemaps and remote data sources need network access.

## I cannot find the plugin in the sidebar

In Bohrium, confirm **经纬知图** is installed and enabled, then use a **local** workspace. On the new-task page, the plugin's entry prepares an opening request for you to send. You can also send “Open Jingwei Zhitu. Use jwzt_connect to connect to this conversation.” Once the conversation exists, open its right-sidebar tab selector.

In DSH, the local plugin's entry is **经纬知图·本地体验**; the service plugin's entry is **经纬知图**. Initialize the desktop profile by starting DSH once, quit before running the installation command, then reopen it. If `dsh` is unavailable, use the CLI installation entry in DSH or the installation script included in the built tester ZIP.

## The agent is reading the wrong layer or an empty project

Open the workbench in the conversation where you are sending the request. Click the intended row in the layer list, then ask for its name and attributes. A layer row selects the active layer; selecting features on the map is a separate operation.

DSH local tasks use `jwzt_local_*` tools. Bohrium and DSH service tasks use `jwzt_*`. DSH local and service plugins store separate projects. A new local conversation starts its own project. To reuse a local map, download its `.rgis` backup and load that backup in the target conversation. Loading a backup replaces that conversation's current local project and retains a version before the change.

## Data import is slow, fails, or produces no layer

Start with one file under 20 MiB. In Bohrium, use the project-name menu → **导入数据…**. In DSH local, use **导入数据**. Use the project backup action for `.rgis` files.

For Shapefiles, keep the matching `.shp`, `.shx`, `.dbf`, and available `.prj` files together in one ZIP. For CSV, provide the coordinate columns and coordinate system. A file's size alone does not determine processing time; geometry complexity and raster dimensions also affect browser work. Keep the workbench open and wait for its saved status before submitting another modification.

To check an import, ask for the layer name, feature count or raster dimensions, and extent. If the layer exists but the map looks empty, check visibility, active map, and map extent before importing again. You can use **添加示例国家数据** on an empty map to check the engine with its bundled country boundaries.

## Why can't it download a DEM or access a remote catalog?

The local editions can calculate slope from an existing suitable DEM. The automated `raster.addDem` download, mosaicking, and reprojection pipeline belongs to the DSH service edition.

Other supported network commands follow the host's approval policy. With `ask`, wait for the approval card and approve the specific request. With `never`, per-call approval is disabled. A user must choose an appropriate host session policy before retrying that network operation. In Bohrium, `jwzt_describe` reports `host_approval.policy`; the composer label alone does not establish this policy. Rejected, canceled, and timed-out operations are not automatically replayed.

## The engine timed out or saving is paused

Keep the current workbench open. If available, download the current project backup before replacing or closing anything. When save controls remain enabled, use the project-name menu → **保存状态与重试** in Bohrium, or **保存** in DSH local. A blocked recovery screen may disable these controls; use its backup or retry actions when offered and retain the error for diagnosis. After recovery, inspect the saved layer list and revision, then continue the remaining task. An existing export execution ID can be checked with Bohrium's `jwzt_export_status`.

If the message remains, record the exact error and last operation. A cloud-version replacement applies to service-backed projects and can replace the visible state; keep a backup and verify which saved revision you want before loading it. The independent local editions restore from local saves or `.rgis` backups.

## The chat image is missing, or it says “exported” but I cannot see a file

In Bohrium, open **导出记录**, also under **⋯** in a narrow window. In DSH local, click **下载刚导出的图** after export. Open the downloaded file to inspect it. If the export is still running in Bohrium, ask the agent to query its original execution ID with `jwzt_export_status`.

A map export supports PNG. A layout export supports PNG, PDF, and SVG. Set up a layout when you need a legend, north arrow, scale bar, or fixed paper size. Check the actual file's content and dimensions before using it in a report.

## Where are projects saved, and how do I move them?

| Edition | Default local storage |
| --- | --- |
| Bohrium local | `~/Library/Application Support/jwzt-scix/local-projects` |
| DSH local | `~/.dsh/jwzt-local-v1`, or `jwzt-local-v1` inside a custom `DSH_HOME` |

For a portable project, use **下载工程备份** and load the `.rgis` file through the backup action in the destination workbench. To back up the complete Bohrium installation's local project associations, include the entire `jwzt-scix` directory. Confirm saves have completed before copying local storage. Exported figures should also be retained separately.

Local saving has a 256 MiB uncompressed project limit, a 32 MiB compressed project limit, and a 32 MiB figure limit. For large rasters, use a smaller extent or resolution before import. Confirm **已保存到本机** before closing; unfinished operations stop when the workbench or client closes.

## Where are the theme, Skill library, and versions?

In Bohrium, look in the top toolbar or **⋯** for **深色 / 浅色**, **Skill 库**, and **版本与复现**. In DSH local, use **制图技能** and **版本记录** above the map. Agent modifications retain a baseline version automatically; ask for the saved version and diff after a change.

## Reporting a problem

In [GitHub Issues](https://github.com/haogx894-afk/jingwei-zhitu-plugins/issues), include the operating system, host and plugin versions, local or service edition, steps to reproduce, expected result, and exact error. For import problems, include format, file size, and feature count or raster dimensions if known. Crop screenshots to the relevant controls and remove credentials, personal paths, project names, and private conversations.
