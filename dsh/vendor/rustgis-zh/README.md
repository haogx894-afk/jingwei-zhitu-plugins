# RustGIS 本地中文资源

这些文件随应用源码和 Docker 构建一起提供。构建时字体嵌入 WASM，翻译表编译为内置中文目录；运行时不从外部字体服务器下载中文资源。

| 文件 | 来源与许可 | SHA256 |
| --- | --- | --- |
| NotoSansSC-Regular.otf | RustGIS 使用的 https://assets.rustgis.app/fonts/NotoSansSC-Regular.otf；Noto Sans SC 2.004，SIL OFL 1.1 | faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9 |
| zh.tsv | opengeos/RustGIS 提交 6db08fe7203a54d568deeefcc21f6a7dcc38f26a，crates/ui-egui/src/i18n/zh.tsv；Apache-2.0 | deff2feddfdf0e03555225c4531678a5e523f7db95d0c9ccf26380a1e4e46d1f |

字体文件内版权声明：© 2014–2021 Adobe (http://www.adobe.com/)。字体未修改。OFL.txt 保留许可证全文，来自 https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/LICENSE 。翻译表版权许可见 LICENSE-RustGIS。构建产物也保留这两份许可证。

更新资源时核对来源、版本、许可与摘要，再执行 scripts/build_rustgis_web.py。构建标记包含所有中文资源及构建脚本的摘要，避免沿用缺少字体的旧包。英文命令标识和未翻译的上游提示不会被此资源包自动翻译。

## 验证记录（2026-11-16）

- Web release 构建通过。新增 `host_chinese` 原生 UI 测试通过：在公开应用接口安装字体后驱动实际界面帧，检查中文语言、导出字形覆盖和字体下载次数为零。
- Chrome 使用全新浏览器上下文、英文区域设置，并阻断 `assets.rustgis.app`，启动与刷新均显示中文；字体请求为零，浏览器 pageerror 为零。
- 使用六要素样例，通过原生布局接口导出 PNG，实际图片完整显示“面积（km²）”与“村界”；刷新恢复后标题保持完整。未修改用户工程。
- Docker 构建阶段已加入资源复制，本轮未构建 Docker 镜像；未调用真实模型。验证范围是本项目自托管 Web 版本。

原生测试在构建脚本已准备好源码与资源后运行：

```sh
cargo test --locked --manifest-path .data/native-build/source/Cargo.toml -p rustgis-ui-egui --test host_chinese
```
