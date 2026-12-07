# 开发插件

## 沿用兼容协议

经纬知图 GIS 沿用上游的 `plugin.json`、`.rgplugin` 与 ABI v1。当前不另起不兼容的规范。兼容所需的 SDK、字段和 ABI 导出名称保留原名；它们不是产品页面品牌。

## 最小包

```text
my-analysis/
├── plugin.json
└── plugin.wasm
```

```json
{
  "id": "my-analysis",
  "name": "我的分析工具",
  "version": "0.1.0",
  "author": "你的姓名或团队",
  "license": "MIT",
  "entry": "plugin.wasm",
  "abi": 1,
  "permissions": ["edit"],
  "commands": [
    {"id": "layer-report", "label": "图层报告", "params": "{}"}
  ]
}
```

`plugin.json` 放在 ZIP 根目录，或一层顶级目录下；打包后扩展名为 `.rgplugin`。模块由你实现；上面的 JSON 本身不是可运行插件。

| 字段 | 约定 |
|---|---|
| id | 小写字母起始，1–64 位字母、数字、连字符 |
| runtime | `wasm`（默认）、`skills`、`process` |
| version | 数字版本；升级时变更版本和校验值 |
| minRustgisVersion | 与引擎保持兼容的最低版本；不要为绕过校验删除它 |
| commands | 命令 ID、显示名、参数说明 |
| tools | 工具参数规范，如图层、字段、数字、文件 |
| i18n | 插件自己的翻译，例如 `zh-CN` 与英文原文 |
| skills | 包内 `skills/<name>/SKILL.md` 的名称列表 |

## WebAssembly SDK

从[上游 Rust 模板](https://github.com/opengeos/rustgis-plugin-template)开始，使用 `rustgis-plugin` SDK。目标为 `wasm32-unknown-unknown`。宿主 API 可读取图层、要素与视图，按权限提交命令或输出图层。

ABI v1 使用模块名 `rustgis` 的 `call`、`result`、`log` 导入，以及 `rustgis_alloc`、`rustgis_call` 导出。不要仅为改品牌而重命名这些符号，否则已有插件无法加载。完整请求/结果格式见[上游 ABI 规范](https://rustgis.app/plugins/#the-abi-version-1)。

## 测试与分发

先用合成数据从文件安装，检查成功、失败、撤销、禁用与重新加载；核验要素数量、坐标系和属性。声明最少权限。分发时提供源码地址、许可证、包 SHA-256 和版本。不要把用户数据或凭据放进包中。

经纬知图暂未提供公开插件投稿服务；本地镜像由维护者更新锁定清单。修改别人的插件可以注明“经纬知图维护”，同时保留原作者和许可要求。
