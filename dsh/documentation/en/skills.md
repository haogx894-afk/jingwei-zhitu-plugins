# Skills: reusable task workflows

A Skill contains task instructions and supporting resources. It is not another model and is not limited to mapping: data inspection, spatial analysis, map series and publication checks are also valid uses.

## Standard format

JwztGIS uses the [Agent Skills](https://agentskills.io/specification) `SKILL.md` structure: YAML metadata followed by Markdown. The directory name matches `name`.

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
description: Map village polygons by area and verify units and classification.
metadata:
  jwzt-display-name: Village area map
  jwzt-category: 制图
---

## Steps
Inspect CRS and geometry before calculating geodesic area.
Read references/area-method.md when the method needs explanation.
Confirm classification settings; read legend labels and breaks back before export.
```

`name` and `description` are required. Optional `license`, `compatibility` and `allowed-tools` values are strings; `metadata` values are strings too. In this application, `allowed-tools` is preserved as metadata and does not grant additional authority.

## Import a complete Skill

Open **Skill Library**, then **Import Folder** or **Import ZIP / SKILL.md** (the current app labels are Chinese). Select the entire `village-area` directory. ZIPs may have `SKILL.md` at their root or inside one matching directory. Review the resource list before saving.

Uploading a single `SKILL.md` does not upload files referenced on your computer. Use a folder or ZIP when resources are needed. Folder imports omit hidden files and `__MACOSX`.

## Compatibility

| Item | Behaviour |
|---|---|
| Limits | 100 files, 5 MiB; main file up to 64 KiB |
| references, assets | Paths and bytes preserved; UTF-8 text read on demand |
| scripts | Retained for export; **not executed or read as script resources** |
| Binary resources | Stored and exported, not automatically sent to the model |
| Multiple Skills | One per import; a ZIP containing an entire library is not supported |
| Versions | Edits create revisions; existing projects retain pinned versions |

This does not implement every execution capability permitted by the interchange format. Including a script does not mean this website runs it.

## Progressive loading

The model initially sees a catalogue of names and purposes. It uses `read_skill` to request a body, then specific resources. A text resource is limited to 32,000 characters; bodies and resources have a 90,000-character turn budget and up to six read rounds. Project-pinned Skills load first.

Skills with resources export as complete ZIPs and can be reimported. Remove private dataset names, credentials and dataset-specific assumptions before sharing a workflow.
