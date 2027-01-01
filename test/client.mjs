import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function startClient(name, nodeArgs = []) {
  const client = new Client({ name, version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [...nodeArgs, "dist/index.js"],
      env: { ...process.env },
    }),
  );
  return client;
}

export async function connect(nodeArgs = []) {
  const client = await startClient("lab", nodeArgs);
  return {
    close: () => client.close(),
    async run(name, args) {
      const result = await client.callTool(
        { name, arguments: args },
        undefined,
        {
          timeout: 210000,
        },
      );
      console.log(name, result.content[0].text);
      if (result.isError) throw new Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    },
  };
}

export function fresh() {
  assert.ok(process.env.EA_TEST_FOLDER);
  return process.env.EA_TEST_FOLDER + "/" + randomUUID() + ".excalidraw.md";
}

export const bytes = (path) =>
  readFile(join(process.env.OBSIDIAN_VAULT_PATH, path));
