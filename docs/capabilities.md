# Tools and limits

The MCP tool list supplies the full input schemas. Drawing paths are vault-relative and end in `.excalidraw.md`. Use a fresh `requestId` for each write.

## Graphs

| Tool | Contract |
| --- | --- |
| `plan_graph` | Offline ELK layout. Up to 160 nodes and 320 edges, direction DOWN or RIGHT. See [graph input](../examples/graph.json). |
| `create_graph` | Creates a new path and opens it in dark mode at 100% zoom. Keep `data.idMap` for subsequent edits. |
| `sync_graph` | Start with a new path and a `desired` graph with stable node and edge IDs. Review the plan before applying. |

For sync, repeat the same input with the returned `confirm` and a request ID. Pass exactly the approved IDs from `remove` in `allowDelete`. Reparenting replaces an edge. Node deletion also requires approval for its label and removed arrows. The server rejects unmanaged dependencies. Manual placement and styling survive. Concurrent edits to a label or link can return `FIELD_CONFLICT`. An empty plan leaves the file unchanged.

## Read and edit

| Tool | Contract |
| --- | --- |
| `status` | Checks the configured vault and reports plugin readiness and protocol version. |
| `open_drawing` | Activates the requested view at 100% zoom. Obsidian may auto-fit when opened independently. |
| `read_drawing` | Select `live`, `disk` or `auto`. Detail can be `summary`, `elements` or `images`. Use the same revision across pages of up to 200 elements. |
| `selection` | Returns selected objects and bound label IDs. An empty selection produces `INVALID_INPUT`. |
| `apply_edits` | Up to 100 operations. Add, update, connect, group, ungroup or insert a local PNG, JPEG or WebP. |
| `delete_elements` | Preview independent IDs. Repeat with the confirmation digest and request ID. Rejects a full clear or a scene over 200 elements. |
| `edit_shape` | Convert an independent rectangle, ellipse or diamond in place, or detach an element from the specified frame. |
| `reshape_path` | Supply relative points starting at [0, 0] and `curved`. Keep bound endpoints fixed. Locked, rotated, elbowed or labelled paths are excluded. |
| `embed_note` | Insert a local Markdown file at x/y with width and height. Optional anchors use `heading` or `block` and a value without the prefix. |

Read the live revision before editing and pass it as `expectedRevision`. Specify `view` for duplicate tabs. The last three tools require the active view. Use a text element's ID for label edits. Add accepts rectangle, ellipse, diamond, text, frame, line, arrow and stickynote. Stickynotes require a label. A frame references its children by ID.

## Inspect and recover

| Tool | Contract |
| --- | --- |
| `inspect_drawing` | Checks bounds, frames, titles, bindings and routes. Crossings are separate from defects. Inspection stops above 8192 flattened segments. |
| `export_preview` | Dark by default. Choose light, an area or the live selection. Omit `out` for a unique PNG or supply a new PNG or SVG path. Inline PNG is limited to 2 MiB and 8 million pixels. |
| `receipt` | Look up the original request ID. Set `adapter` to true for `edit_shape`, `reshape_path` and `embed_note`. |

On `STALE_REVISION` or `PLAN_MISMATCH`, read again and review a new plan. On timeout check the receipt and both live and disk state. Native receipts can expire after 15 minutes or a session change. For pending sync use `recover` with the original ID and desired graph. Restore a backup only to a new name. Backups exclude external assets.

An `appearanceError` can follow a successful creation. `EDIT_SAVED_FORMAT_UNCONFIRMED` means the edit was saved but the final encoding was not verified. Do not retry either write blindly.
