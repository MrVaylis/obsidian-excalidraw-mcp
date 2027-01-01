import { readFile } from "node:fs/promises";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerTools } from "./tools.js";

const skill = await readFile(
  new URL("../skills/obsidian-excalidraw/SKILL.md", import.meta.url),
  "utf8",
);
const server = new McpServer(
  {
    name: "obsidian-excalidraw-mcp",
    version: "0.1.0",
  },
  { instructions: skill },
);
server.registerResource(
  "obsidian-excalidraw",
  "skill://obsidian-excalidraw/SKILL.md",
  {
    mimeType: "text/markdown",
    description: "Board editing, synchronization and recovery guide",
  },
  async (uri) => ({
    contents: [{ uri: uri.href, text: skill, mimeType: "text/markdown" }],
  }),
);

registerTools(server);
await server.connect(new StdioServerTransport());
