# Obsidian Excalidraw MCP

This local stdio server lets an agent create, inspect and edit Excalidraw drawings in an Obsidian vault. It also lays out graphs offline.

## Design principles

- Obsidian owns the vault. The installed Excalidraw plugin owns scene serialization and rendering.
- Treat the chosen vault, drawing, view and revision as part of the edit. Refuse ambiguous targets.
- Use actual element IDs for edits. Never infer ownership from a label.
- Preview deletions and graph changes. Preserve unrelated objects and manual edits.
- Verify persistence before reporting success. Recover uncertain writes before repeating them.

## Guides

- [Setup and verification](setup.md)
- [Tools and limits](capabilities.md)
- [Architecture and file map](architecture.md)
- [Open work](backlog.md)
