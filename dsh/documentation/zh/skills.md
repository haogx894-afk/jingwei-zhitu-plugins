# Skill：把常用方法保存为流程

Skill 是任务说明与相关资源，不是新装一个模型，也不必只用于制图。数据检查、空间分析、系列图与论文检查都可以做成 Skill。

## 标准格式

采用 [Agent Skills](https://agentskills.io/specification) 的 `SKILL.md` 结构：YAML 元数据 + Markdown 正文。目录名与 `name` 一致。

```text
village-area/
├── SKILL.md
├── references/
│   └── area-method.md
├── scripts/
│   └── validate.py
└── assets/
    └── palette.json
```

```markdown
---
name: village-area
description: 按村级行政区面积制图，并核对面积单位与分级结果。
metadata:
  jwzt-display-name: 村级面积图
  jwzt-category: 制图
---

## 步骤
先检查坐标系与几何，再计算大地测量面积。
需要解释计算方法时读取 references/area-method.md。
分级前确认方法和类别，导出前回读图例和断点。
```

`name` 与 `description` 必填。`license`、`compatibility`、`allowed-tools` 为可选字符串；`metadata` 的值为字符串。`allowed-tools` 在本项目中仅作为元数据保存，不会因此扩大权限。

## 导入完整 Skill

打开顶部 **Skill 库**，选择 **导入文件夹** 或 **导入 ZIP / SKILL.md**。文件夹选整个 `village-area`；ZIP 可以在根目录放 `SKILL.md`，也可以包一层同名目录。预览“附带资源”后保存。

直接上传单个 `SKILL.md` 不会自动把你电脑上的相对路径文件一起上传。需要资源就导入整个文件夹或 ZIP。文件夹导入跳过隐藏文件与 `__MACOSX`。

## 当前兼容范围

| 项目 | 行为 |
|---|---|
| 包大小 | 最多 100 个文件、5 MiB；主文件最多 64 KiB |
| references、assets | 保留路径与字节；按需读取 UTF-8 文本 |
| scripts | 保存和导出，**不执行，也不作为脚本资源读取** |
| 二进制资源 | 可随包保存与导出，不自动发送给模型 |
| 多个 Skill | 每次导入一个；不支持一个 ZIP 导入整个 Skill 库 |
| 版本 | 编辑生成新版本；旧工程继续采用已固定的版本 |

这不是标准允许内容的全部执行能力。比如标准包中可以有脚本，并不表示本网站会运行它。

## 渐进式加载

模型先看名称和用途目录，选择后用 `read_skill` 读正文，再按任务读取具体资源。单个文本资源读取上限为 32,000 字符，本轮正文与资源总预算 90,000 字符，最多 6 轮读取。固定在工程中的 Skill 会优先载入。

导出含资源的 Skill 会得到完整 ZIP，可重新导入。修改前应删除真实项目中的私有名称、密钥和不适用于其他数据的固定参数。
