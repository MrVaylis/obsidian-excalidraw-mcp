# Obsidian Excalidraw MCP

Local TypeScript stdio server for the installed [Excalidraw CLI](https://github.com/zsviczian/obsidian-excalidraw-plugin/blob/2.30.2/docs/CLI.md). The plugin serializes drawings and renders images. ELK plans graphs offline. New drawings use the dark theme and 100% zoom. Both PNG and SVG default to dark. Pass `"theme":"light"` for a light export.

## Install

Use Node.js 22+ with npm. Start Obsidian Desktop with the CLI registered and Excalidraw enabled. Use a disposable local vault for acceptance. Keep the default .obsidian configuration folder. Use a canonical path, a unique vault name and the Windows console launcher Obsidian.com.

```sh
git clone https://github.com/MrVaylis/obsidian-excalidraw-mcp.git
cd obsidian-excalidraw-mcp
npm ci
npm run typecheck
npm run build
npm test
npm run contracts
```

Replace placeholders in [Codex config.toml](examples/codex.toml), [Claude Code .mcp.json](examples/claude.json) or [OpenCode opencode.json](examples/opencode.json). Merge the server entry into your local client configuration and restart the client. Copy skills/obsidian-excalidraw into the client's skills directory, for example ~/.agents/skills, ~/.claude/skills or ~/.config/opencode/skills. Verify discovery and status before writing. The server includes the guide in its initialization instructions and exposes it at `skill://obsidian-excalidraw/SKILL.md`. Keep the skills directory next to dist. Claude Code may require project approval. With OpenCode you can set OPENCODE_CONFIG to the absolute configuration path and run `opencode mcp list`.

## Tools

| Tool | Inputs and behavior |
| --- | --- |
| status | Check data.vault, ready, converter, apiVersion and version. |
| plan_graph | [Example](examples/graph.json). Up to 160 nodes and 320 edges. DOWN or RIGHT direction, optional node width and height. |
| create_graph | Graph fields plus a new path ending in .excalidraw.md and requestId. The plugin opens the file and applies dark mode and 100% zoom. Preserve data.idMap. |
| open_drawing | Trusted path and optional view ID. Opening can run drawing scripts. Sets live zoom to 100%. |
| read_drawing | path, optional view, source live/disk/auto, detail summary/elements/images. Carry revision when offset is positive. Maximum page size 200. |
| selection | path and optional view. Select first. Empty selection returns INVALID_INPUT. |
| apply_edits | path, optional view, requestId, expectedRevision from live read, operations array. Use real IDs for existing objects. |
| delete_elements | Supply path, expectedRevision and ids. Review selected objects. Repeat with confirm and requestId only for approved independent items. Refuses whole-scene removal and scenes exceeding 200 items. |
| edit_shape | On the active drawing supply path, requestId, expectedRevision and change with id and either shape (rectangle, diamond, ellipse) or detachFromFrame (current frame ID). Independent elements only. |
| reshape_path | On the active live drawing supply path, requestId, expectedRevision and change with id, curved and relative points starting at [0,0]. Keep bound endpoints. Locked, rotated, elbowed or labelled paths are excluded. |
| embed_note | On the active drawing supply path, requestId, expectedRevision and change with note, x, y, width, height. Optional anchor uses kind heading or block and value without prefix. Requires an indexed Markdown file. |
| export_preview | path and requestId. A unique PNG is generated unless out is supplied. Optional theme, source, area with x/y/width/height, selectedOnly and inline. Inline PNG includes MCP image content capped at 2 MiB. Use a new .svg path for SVG. |
| inspect_drawing | path and optional source disk/live. Axis-aligned bounds, frame containment, title clearance, label and arrow bindings, straight and smoothed paths and crossings. See limits below. |
| sync_graph | Use from the first creation. Supply path and desired graph with explicit stable edge IDs. See below. |
| receipt | requestId. Pass adapter true for edit_shape, reshape_path and embed_note. |

Example operations for apply_edits, using actual IDs from the drawing for updates. Points are relative to the path origin. Change arrow thickness with strokeWidth, text size with fontSize and arrow extent with reshape_path.

```json
[
  {"op":"update","id":"textId","set":{"text":"Updated","fontSize":24}},
  {"op":"update","id":"arrowId","set":{"strokeColor":"#9c36b5","strokeWidth":3}},
  {"op":"add","elements":[{"type":"arrow","id":"curve","x":0,"y":0,"points":[[0,0],[90,65],[180,-20],[270,70],[380,0]],"roundness":{"type":2}}]}
]
```

Add rectangle, ellipse, diamond, stickynote (requires label), text, frame with children, line or arrow. Use connect with from/to, group with ids, ungroup with ids and groupId, or image with id, asset, x and y. Use a local PNG, JPEG or WebP. Use update on the actual text element for a bound label. Native property support varies by element. Read back the specific field. Use edit_shape only for independent geometric shapes. Freehand point editing is unavailable.

## Document formats

For a single plain JSON Drawing section, open_drawing sets the next save in that view to plain. On native apply, the server verifies the stored format and, if needed, asks the same 2.30.2 view to save again without compression. This requires the returned revision and view ID to still match. No global setting is changed. EDIT_SAVED_FORMAT_UNCONFIRMED means the edit already succeeded but the final encoding could not be verified. Read before further edits. Later independent saves can still follow plugin preferences. This control does not cover every EA operation.

The desktop editor can normalize CRLF to LF and the native disk reader can reject CRLF before the first normal save. Compare a disposable copy with the plugin's own save. Opening and editing never promises byte-identical line endings. In a UI acceptance run, select a labelled box in a drawing with a freehand stroke, a group, an attachment, custom frontmatter and a block link. Record its live revision, move the box in the editor and verify a stale write leaves the file unchanged. After a fresh label edit, close and reopen and compare the semantic fields, IDs in order, asset references and Markdown header against that control.

## Synchronization and recovery

Preview sync_graph without confirm. To apply, repeat identical input with the returned confirm, a fresh requestId and only the explicitly approved IDs from remove in allowDelete. Reparenting replaces the edge. Existing node sizes and direction are layout hints at creation. Use apply_edits for later geometry. Manual positions, styles and unrelated elements stay outside the patch. Label or link divergence yields FIELD_CONFLICT on simultaneous edits. Removing a node requires approval for its box, bound label and all removed arrows. Locked elements, groups, frames, manual dependencies and conflicting text or links block removal. A missing map never triggers text matching. An unchanged plan produces zero operations.

State is local under ~/.obsidian-excalidraw-mcp, keyed by vault and drawing path digests. Keep the same OS account and paths. A .pending journal precedes the write. After saved receipt and disk verification a rename publishes the map. A .bak file preserves the previous drawing before each sync edit. Copy a backup into a **new** vault path with exclusive creation, open and compare. Never overwrite newer work. Backups exclude external assets. Protect local state as private data.

After a timeout inspect receipt, then read live and disk. Native receipts are session-local and can expire after 15 minutes. For pending sync repeat with recover true, the original requestId and desired. If no verified receipt remains, preserve the journal for manual reconciliation. Never retry an unknown write blindly. STALE_REVISION and PLAN_MISMATCH require a fresh read and review. For appearanceError the creation may already be saved. Read before further action.

## Compatibility and acceptance

| Component | Evidence and limits |
| --- | --- |
| Windows, Node 26.1.0, Obsidian 1.16.3, plugin 2.30.2 | Live v1 CLI, EA, edits, selection, disk reads, exports and sync. No guarantee for other builds. |
| API 1.12.2+ | Target for registered CLI. Status and installed schemas decide capability. Older or missing CLI blocks native access. Offline planning remains available. |
| Protocol v1 | Exact reviewed create, apply, open and export schema digests. Unknown envelope versions and schema drift block affected writes. Fixed EA functions require 2.30.2 and CLI eval. No MCP input accepts executable code. |
| Node 22 and 24 on Windows and Linux | CI runs typecheck, build, simulated CLI, MCP, schema and skill checks. Live tests require a local desktop and run separately. |

Set OBSIDIAN_BIN, OBSIDIAN_VAULT_PATH, OBSIDIAN_VAULT_ID and EA_TEST_FOLDER (an existing disposable relative folder). Verify a unique marker with the CLI before mutation. Requests briefly use ea-request-UUID.json in the vault root. Synchronization tools may see these files. Avoid private payloads. Normal completion removes only the generated request. Check for leftovers after crashes. Use trusted local directories without concurrent path replacement.

```sh
npm run live
npm run live -- --create --select
node test/plain-live.mjs
node test/matrix-live.mjs
node test/group-live.mjs
node test/shapes-live.mjs
node test/note-live.mjs
node test/sync-live.mjs
node test/visual-live.mjs
node test/recheck-live.mjs
```

Run one desktop test at a time. The matrix checks eight element types, stable pagination, links, fonts, colors, routes, bindings, frame detachment, local images, groups and explicit deletion. It checks file bytes after rejected requests. Separate tests exercise notes, revisions, selection and synchronization.

These tests create persistent synthetic files and open tabs. The optional select flag uses the desktop API to select a synthetic element. Review rendered images at full size, close and reopen the test tab, check disk IDs, bindings and metadata. The sync test deliberately terminates its own MCP child before the map rename, restarts it and verifies receipt recovery against the saved file. The visual suite retries once with wider nodes and reports unresolved defects. Obsidian's own zoom-to-fit preference can override saved zoom when opening outside MCP. Full preservation of arbitrary hand-edited Markdown, compressed drawings and attachments is not certified. Work on copies. The weekly workflow reports changes to the latest stable plugin without installing anything.

## Visual review

The visual matrix exports PNG and SVG for both orientations and themes. It covers a five-level tree with 40 nodes, a shared child, a cycle, long labels and an independently placed block. Check every export at native resolution. For wide or tall images use overlapping tiles without resizing. Wait for embedded fonts before rasterizing SVG. A live Markdown embed can show its text in the editor while a native export shows only its wiki link.

The detector approximates non-elbowed smooth paths with cubic segments and adaptive subdivision (0.25 scene units, depth capped at 10). It reports each affected path/box pair once and counts path crossings separately. Title clearance uses estimated axis-aligned bounds. It cannot certify rotated content, exact glyph bounds or random stroke jitter. An inspection exceeding 8192 flattened segments stops with INSPECTION_SEGMENT_LIMIT. The recheck scenario places a small box on a bend missed by the chord, checks that a repeated unchanged render stops with diagnostics, then verifies a separate repair pass on the same scene.

## Repeating client acceptance

Use an isolated trusted project and a synthetic drawing. Confirm the configured server name and approve only the intended test entry. For Claude Code, check `claude mcp list`. For OpenCode, check `opencode mcp list` and use a standalone run if another service owns the default port. Client approval does not grant permission to modify existing drawings.

1. Ask the agent to create a one-node graph labelled Start at a new path and read it from the live scene. Omit optional view and revision fields on the first read.
2. Ask it to change the text element to Finish using the exact live revision and a new requestId. Never use a disk revision or the box ID for this update.
3. Require a second read from disk. Check the client tool log for a saved creation and update, the same text ID and the final string. On a stale revision read again before preparing a new operation.
