import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
export async function connect(nodeArgs = []) {
  const client = new Client({ name: "lab", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [...nodeArgs, "dist/index.js"],
      env: { ...process.env },
    }),
  );
  return {
    close: () => client.close(),
    async run(name, args) {
      const r = await client.callTool({ name, arguments: args }, undefined, {
        timeout: 210000,
      });
      console.log(name, r.content[0].text);
      if (r.isError) throw Error(r.content[0].text);
      return JSON.parse(r.content[0].text);
    },
  };
}
export function fresh() {
  assert.ok(process.env.EA_TEST_FOLDER);
  return process.env.EA_TEST_FOLDER + "/" + randomUUID() + ".excalidraw.md";
}
export const bytes = (path) =>
  readFile(join(process.env.OBSIDIAN_VAULT_PATH, path));
