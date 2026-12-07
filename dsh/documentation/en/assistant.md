# AI assistant

## Analysis and mapping in one conversation

The assistant operates GIS tools, reads Skills, inspects fields, explains methods and organises workflows. Configure the endpoint, model and API key in model connection settings. Do not put secrets in Skills or chat text.

## Conversations belong to projects

History is organised under the current project and changes when you switch projects. A new conversation is not a new project. Model execution and project saving are separate states; a completed response does not prove the project has saved.

## Inspect execution when needed

Read the result by default and expand execution records for tool calls, status and errors. These records are not private model reasoning. Drag the assistant boundary to resize it; use the right-edge handle to reopen a collapsed assistant.

## Skill loading

The model first receives a catalogue of purposes, then reads selected bodies and text resources on demand. A project-pinned Skill is prioritised for the turn. Resources are not all loaded on every turn. The pinned choice remains project-scoped, not an independent per-conversation setting.

The interface can summarise selected conversations into a Skill draft. Review dataset names, paths, parameters and scope before saving. Direct natural-language edits to the library and complete source-conversation provenance remain incomplete; an assistant's response alone is not proof of persistence.
