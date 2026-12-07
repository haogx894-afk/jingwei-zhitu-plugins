# Troubleshooting

## Skill import failed

Choose a directory containing exactly one `SKILL.md`; its directory name must match YAML `name`. Preserve that structure in ZIPs. Limits are 100 files, 5 MiB expanded and 64 KiB for the main file. Absolute paths, `..` and duplicate paths are rejected. `references/`, `scripts/` and `assets/` may have subdirectories.

## A plugin cannot download or load

Check the local registry URL, package hash, minimum version and runtime. Process plugins cannot be installed in the web app. Package availability does not ensure access to remote maps or datasets. Do not bypass hashes or version checks to force installation.

## The assistant reports success but the figure did not change

Expand execution records and inspect the actual calls and final verification. Confirm the target layer and active layout. An earlier failed attempt may have succeeded on retry; an old error alone is not the final outcome. Read properties back for important changes.

## Saving failed or sign-in expired

Keep the page open and try downloading a project backup. Sign in again and inspect save status. Do not clear browser storage while saving is unresolved.

## HTML and Canvas behave differently

Refresh to receive current frontend assets. Full GIS renders inside a Canvas, so browser element inspection selects the canvas instead of its individual drawn buttons.
