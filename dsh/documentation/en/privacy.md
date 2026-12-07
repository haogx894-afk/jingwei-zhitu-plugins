# Data and credentials

## What the model can see

To complete a task, the assistant sends conversation content, tool context, requested attachment summaries and Skill content to the configured model service. Browser-side computation does not mean all data always stays in the browser.

## Credentials and connections

Enter API keys in model connection settings. Do not embed secrets in Skills, plugin packages or project notes. Inspect network permissions before enabling a plugin: network-enabled plugins may transmit information they can read from a project.

## Local mirrors

Mirrored packages retain authors, licences and provenance. SHA-256 verification ensures package integrity, not unconditional trust in third-party code. Users choose which plugins to install; mirroring does not execute them automatically.

Production deployments still need HTTPS, access controls, backups and applicable privacy terms. This page describes technical flows, not an operator's legal data policy.
