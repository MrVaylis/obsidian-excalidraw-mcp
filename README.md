# Obsidian Excalidraw MCP

Previews default to the dark theme for both PNG and SVG. Pass `"theme": "light"` to `export_preview` for a light background. The adapter leaves Obsidian preferences unchanged.

Independent TypeScript MCP server over stdio. The installed Obsidian Excalidraw plugin owns scene serialization, edits and rendering. ELK provides offline graph layout. This project has no separate editor, listener, arbitrary script runner or direct drawing-file writer.

## Requirements

- Node.js 22+ and npm. Development tests ran on Linux with Node 24.
- For native tools, start Obsidian Desktop with CLI enabled, API 1.12.2+ and the Excalidraw plugin. Target protocol v1 from [plugin 2.30.2](https://github.com/zsviczian/obsidian-excalidraw-plugin/blob/2.30.2/docs/CLI.md). Check the installed version using status. Native compatibility requires a local acceptance run.
- Use the default .obsidian configuration directory. Choose an unambiguous vault name or set its ID. Run the server on the same host as the app.

## Setup

From the extracted directory run `npm ci` and `npm test`. For normal use run `npm run build` then start `node dist/index.js` through your MCP client. Keep stdout for MCP.

Example for Codex config.toml on Windows. Substitute the absolute paths on your computer. Use the console launcher, not Obsidian.exe.

```toml
[mcp_servers.excalidraw]
command = "node"
args = ['C:\Tools\obsidian-excalidraw-mcp\dist\index.js']
tool_timeout_sec = 210

[mcp_servers.excalidraw.env]
OBSIDIAN_BIN = 'C:\Users\USER\AppData\Local\Programs\Obsidian\Obsidian.com'
OBSIDIAN_VAULT_PATH = 'D:\Vaults\Demo'
OBSIDIAN_VAULT_ID = 'Demo'
```

On macOS/Linux the launcher defaults to obsidian on PATH. The vault selector defaults to the directory basename. It must match the directory configured in OBSIDIAN_VAULT_PATH. Parameterized requests briefly create visible ea-request-UUID.json files in that vault. Sync tools can observe them. The server removes them after the command. A forced shutdown can leave a file behind. Do not put credentials in drawings or requests.

## Workflow

1. Call status and verify the vault, readiness and converter. plan_graph works without Obsidian. See examples/graph.json for the input. The limit is 160 nodes and 320 edges. ELK coordinates are a proposal, not a font-aware rendering check.
2. Call create_graph with the same graph plus path (e.g. Maps/Overview.excalidraw.md in an existing folder) and a unique requestId. Record returned idMap. Logical labels are local to the request.
3. For an edit, open the target drawing in Obsidian. Call read_drawing with source live, detail elements and the exact path. Use selection for a smaller scope. Pass view if multiple views exist. For further pages supply revision and offset.
4. Call apply_edits with path, fresh expectedRevision, unique requestId and operations. Supported operations include adding rectangles, updating text or style and connecting existing elements. Use the actual text ID for a bound label. Example operations array:
   `[{"op":"update","id":"actualTextId","set":{"text":"Updated label"}}]`
5. Check ok, mutation and persistence. On STALE_REVISION read again. On timeout use receipt with the same requestId before doing anything else. Native receipts are session-local and can expire after 15 minutes. Read back if uncertain. No automatic replay of ambiguous writes.
6. Call export_preview with path, source disk, a fresh requestId and a new out ending in .png or .svg. Open that file to inspect arrows, labels and links. The tool returns the native receipt, not image bytes.

## Acceptance

Automated tests use a real MCP client and a simulated CLI on Linux. On Windows the Unix mock CLI case is skipped. To test against a real app, configure the same environment variables in a terminal in this directory and run:

```powershell
$env:OBSIDIAN_VAULT_PATH = 'D:\Vaults\Demo'
$env:OBSIDIAN_BIN = 'Obsidian.com'
npm run live
npm run live -- --create
```

The first command checks readiness. The second leaves a new drawing and PNG in the test vault. For edit acceptance use a disposable copy with custom frontmatter, a wiki link, bound text and a hand-drawn shape. Change only a label, verify a stale write fails, reopen and inspect the saved file, metadata and rendered output. Repeat after plugin updates. Existing drawing preservation has not been verified in a running Obsidian instance.

## Scope

This adapter uses the plugin's native dispatcher shared with ea.executeCLI. It does not import EA directly. A fork of [mcp_excalidraw](https://github.com/yctimlin/mcp_excalidraw) is preferable for standalone headless rendering or a separate web canvas. For Obsidian-first workflows the adapter avoids maintaining a second serialization layer. Agents with terminal access may also use the plugin's [native skill](https://github.com/zsviczian/obsidian-excalidraw-plugin/blob/2.30.2/docs/AITrainingData/excalidraw-cli/SKILL.md) without MCP.
