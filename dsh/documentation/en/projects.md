# Projects and history

## Automatic saving and backups

The project menu creates, switches and renames projects, saves immediately and downloads backups. If saving fails, inspect the reason and retry. A generated answer does not mean a saved project. Project files preserve editable GIS state.

## Storage

| Content | Current storage |
|---|---|
| Accounts, conversations, attachment indexes and project metadata | PostgreSQL |
| Project archives, original attachments and output files | SeaweedFS via its S3 interface |
| Active maps and layouts | Browser GIS memory, subsequently archived |

Using PostgreSQL does not mean every feature is stored as a PostGIS row. In-memory edits enter a project archive only after a successful save.

## Restore and reproduce

Use Versions and Reproduction to inspect figure history and parameters. Confirm the version before restoration. Import a project backup into a separate workspace. Conversation history explains operations but cannot replace source data and editable projects.

Personal Skills belong to the account; projects pin a specific version. Editing a library Skill does not silently replace the version selected in existing projects.
