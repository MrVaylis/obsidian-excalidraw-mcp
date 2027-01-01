import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const c = new Client({ name: "acceptance", version: "1" });
await c.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ["dist/index.js"],
    env: { ...process.env },
  }),
);
async function run(name, args) {
  const r = await c.callTool({ name, arguments: args });
  if (r.isError) throw Error(r.content[0].text);
  const a = JSON.parse(r.content[0].text);
  console.log(name, a.status, a.persistence);
  return a;
}
try {
  const s = await run("status", {});
  assert.equal(s.data.ready, true);
  if (process.argv.includes("--create")) {
    const base = "ea-smoke-" + randomUUID(),
      path = base + ".excalidraw.md",
      out = base + ".png";
    console.log(path, out);
    const graph = JSON.parse(await readFile("examples/graph.json", "utf8"));
    await run("create_graph", { ...graph, path, requestId: base });
    const read = await run("read_drawing", { path, source: "disk" });
    assert.match(JSON.stringify(read.data), /Documentation/);
    await run("export_preview", {
      path,
      out,
      requestId: base + "-png",
      source: "disk",
    });
    assert.ok(
      (await stat(join(process.env.OBSIDIAN_VAULT_PATH, out))).size > 0,
    );
  }
} finally {
  await c.close();
}
