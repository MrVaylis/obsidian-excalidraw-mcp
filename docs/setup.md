# Setup and verification

## Connect a client

1. Install Node.js 22 or later with npm. From the repository root run `npm ci`, then `npm run build`. Keep `dist/`, `node_modules/` and `skills/` together.
2. Start Obsidian Desktop with its CLI registered and Excalidraw enabled. Use a canonical local vault path with the default `.obsidian` directory. On Windows point `OBSIDIAN_BIN` at `Obsidian.com`. Elsewhere the launcher defaults to `obsidian`.
3. Merge the appropriate example into your client configuration. Replace the server path, `OBSIDIAN_VAULT_PATH` and `OBSIDIAN_VAULT_ID` with local values. The selector defaults to the directory name.
4. Restart the client. Check that `status` returns the intended vault with `ready` and `converter` true. Only open trusted drawings because they can trigger plugin scripts.

| Client | Configuration | Discovery |
| --- | --- | --- |
| Codex | [config.toml](../examples/codex.toml) | `codex mcp get board` |
| Claude Code | [.mcp.json](../examples/claude.json) | Approve the project entry, then run `claude mcp list` |
| OpenCode | [opencode.json](../examples/opencode.json) | Set `OPENCODE_CONFIG` if needed and run `opencode mcp list` |

For client-side skill discovery, copy the [skill package](../skills/obsidian-excalidraw/) into the client's skills directory. The same instructions are available from the server at `skill://obsidian-excalidraw/SKILL.md`.

## Verify changes

Run `npm run format:check`, `npm run typecheck` and `npm test`. The test command builds the server and includes the contract checks. Use `npm run format` to apply the pinned formatter. [CI](../.github/workflows/checks.yml) tests Node 22 and 24 on Windows and Ubuntu without a desktop.

For live checks, use a disposable vault, export the three client variables in the terminal and set `EA_TEST_FOLDER` to an existing relative test directory. Confirm a unique marker through the CLI. Run the scripts sequentially. They create persistent files and may open tabs.

| Check | Command |
| --- | --- |
| Readiness and edit across reopen | `npm run live`, then `npm run live -- --create --select` |
| Editor operations | `node test/matrix-live.mjs`, `node test/shapes-live.mjs`, `node test/group-live.mjs` |
| Notes and plain format | `node test/note-live.mjs`, `node test/plain-live.mjs` |
| Recovery after stopping the test server before map replacement | `node test/sync-live.mjs` |
| Both themes and orientations, then a controlled collision | `node test/visual-live.mjs`, `node test/recheck-live.mjs` |

For client acceptance, have the agent create a labelled node, change the selected label and verify its original ID and new text on disk. For document preservation, compare a plugin-saved copy before and after the edit, including element order, attachments, grouped objects, freehand strokes, frontmatter and Markdown. Inspect PNG and SVG at native size after fonts load.
