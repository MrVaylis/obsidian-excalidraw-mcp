# Architecture

The server runs on the desktop host. A stdio request goes through schema validation and a tool handler. Offline layout ends there. Native operations verify the vault and use the plugin CLI. Only fixed adapter functions run in Obsidian.

## Source map

| Area | Modules |
| --- | --- |
| MCP boundary | [index.ts](../src/index.ts) loads the skill and starts stdio. [tools.ts](../src/tools.ts) registers tools, validates inputs and returns text or images. |
| Native calls | [cli.ts](../src/cli.ts) runs the launcher and checks protocol v1. [guard.ts](../src/guard.ts) checks paths and records reviewed schema digests. [native.ts](../src/native.ts) manages requests, retries and post-save checks. |
| Desktop integration | [appearance.ts](../src/appearance.ts) controls the view. [format.ts](../src/format.ts) handles plain JSON saves. [editor.ts](../src/editor.ts) defines edit operations. |
| ExcalidrawAutomate | [adapter.ts](../src/adapter.ts) validates changes, records receipts and checks disk state. [ea.ts](../src/ea.ts) contains the self-contained function sent to Obsidian. [obsidian.d.ts](../src/obsidian.d.ts) describes the host API used by these functions. |
| Graphs | [graph.ts](../src/graph.ts) validates topology and builds ELK layouts. [reconcile.ts](../src/reconcile.ts) compares prior, observed and desired state. [sync.ts](../src/sync.ts) journals writes and publishes verified maps. |
| Inspection | [scene.ts](../src/scene.ts) reads revision-bound pages and checks geometry. [curves.ts](../src/curves.ts) flattens smooth paths for intersection tests. |

## Storage and compatibility

Parameterized commands use a unique temporary JSON file in the vault root. The server removes it after the call. A forced shutdown may leave a file visible to sync software. The 2 MiB request limit and reviewed write schemas are checked before dispatch. Retry is limited to an explicit missing input with no mutation.

Local state lives under `~/.obsidian-excalidraw-mcp`. The adapter stores request claims and receipts. Sync keys its maps by vault and drawing path digests. It backs up the old drawing, creates a pending journal, applies the patch and verifies the saved scene before renaming the new map into place.

The fixed adapters target [Excalidraw 2.30.2](https://github.com/zsviczian/obsidian-excalidraw-plugin/blob/2.30.2/docs/CLI.md). The [release monitor](../.github/workflows/plugin.yml) runs [plugin-report.mjs](../scripts/plugin-report.mjs) without installing updates. Compare [schema snapshots](../test/schemas/) and repeat [desktop checks](setup.md#verify-changes) before changing the baseline.
