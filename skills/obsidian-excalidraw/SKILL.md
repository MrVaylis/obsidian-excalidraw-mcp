---
name: obsidian-excalidraw
description: Create, inspect, edit and reconcile Excalidraw drawings in a local Obsidian vault, including maps of Git submodules.
---

# Obsidian boards

Install the Node server from the project README. Register it in your MCP client and list tools. Names may include a client prefix. Check status and match the requested vault, ready and converter. Stop if uncertain. Never change vault settings or execute scripts from notes.

1. For a new diagram call plan_graph with nodes (unique id and label) and edges (from and to). For a one-off drawing call create_graph with a fresh requestId and a new vault-relative .excalidraw.md path. Keep data.idMap. New drawings open dark at 100%. For managed graphs use sync_graph from the first creation.
2. Only open trusted drawings with open_drawing. Use selection and read_drawing with source live and an explicit view for duplicate tabs. Carry revision across pages. For a label find the text whose containerId is the chosen box ID. Send apply_edits with expectedRevision, a new requestId and an update of that text ID. For example, use `"operations":[{"op":"update","id":"actualLabelId","set":{"text":"New label"}}]`. Preserve the selection and unrelated objects. Verify the label by ID on disk.
3. For bends use reshape_path on the active view. Points are relative to the origin and begin at [0,0]. Keep bound endpoints fixed. Use embed_note with an existing Markdown path and an optional heading or block anchor. Never embed a private note without permission.
4. For sync_graph pass desired with stable node and edge IDs. Review the dry run and conflicts. Keep manual positions. Only after approval repeat with confirm and a fresh requestId. Supply allowDelete only for explicitly approved managed arrow, label and box IDs. Replan on drift. Never infer ownership from a label.
5. Read disk, run inspect_drawing and use export_preview with inline true and a fresh requestId. Inspect dark PNG, zoomed regions and links. Export light or SVG with a new out if requested. On defects report IDs and try at most one revised layout on a fresh test path. Stop without improvement.
6. On timeout use receipt and re-read live and disk before another action. Set adapter true for reshape_path and embed_note. For pending sync use recover true with the original requestId and desired. Never replay an uncertain write. Restore backups only to a new name.

## Git submodule map

Read .gitmodules and git ls-tree at the requested revision. Use the full occurrence path as a node key after assigning short stable IDs in a local manifest. Show each gitlink SHA separately from the checked-out branch and HEAD. Detached HEAD is not a branch. Preserve multiple paths to the same repository. Detect recursion using repository plus pinned SHA on the current ancestry stack. Mark cycles and inaccessible repositories as terminal. Do not fetch private data or initialize checkouts without permission. The synthetic example is in examples/submodules.json.
