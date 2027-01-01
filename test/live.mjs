import { execFileSync } from "node:child_process";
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
  if (args.inline) assert.equal(r.content[1]?.type, "image");
  const a = JSON.parse(r.content[0].text);
  console.log(name, JSON.stringify(a));
  return a;
}
try {
  const s = await run("status", {});
  assert.equal(s.data.ready, true);
  if (process.argv.includes("--create")) {
    const folder = process.env.EA_TEST_FOLDER;
    assert.ok(folder);
    const base = "ea-smoke-" + randomUUID(),
      path = folder + "/" + base + ".excalidraw.md",
      out = folder + "/" + base + ".png";
    console.log(path, out);
    const graph = JSON.parse(await readFile("examples/graph.json", "utf8"));
    graph.nodes[0].label = "Карта\nПроект";
    const created = await run("create_graph", {
      ...graph,
      path,
      requestId: base,
    });
    await run("receipt", { requestId: base });
    await run("open_drawing", { path });
    await assert.rejects(run("selection", { path }), /Select elements/);
    if (process.argv.includes("--select")) {
      const code =
        "const view=app.workspace.activeLeaf.view;if(view.file?.path!==" +
        JSON.stringify(path) +
        ')throw Error("wrong view");const api=view.excalidrawAPI;api.updateScene({appState:{selectedElementIds:{[api.getSceneElements()[0].id]:true}}});';
      execFileSync(
        process.env.OBSIDIAN_BIN,
        ["vault=" + process.env.OBSIDIAN_VAULT_ID, "eval", "code=" + code],
        { windowsHide: true },
      );
      await run("selection", { path });
    }
    const live = await run("read_drawing", { path, source: "live" });
    const box = created.data.idMap.root;
    const label = live.data.elements.find((e) => e.containerId === box);
    assert.ok(label);
    const patch = {
      path,
      requestId: base + "-edit",
      expectedRevision: live.data.revision,
      operations: [{ op: "update", id: label.id, set: { text: "Проверено" } }],
    };
    await run("apply_edits", patch);
    await run("apply_edits", patch);
    await assert.rejects(
      run("apply_edits", { ...patch, requestId: base + "-stale" }),
      /STALE_REVISION/,
    );
    const read = await run("read_drawing", { path, source: "disk" });
    assert.match(JSON.stringify(read.data), /Documentation/);
    assert.equal(
      read.data.elements.find((e) => e.id === label.id).text,
      "Проверено",
    );
    if (process.argv.includes("--select")) {
      const code =
        "const leaf=app.workspace.activeLeaf;const v=leaf.view;if(v.file?.path!==" +
        JSON.stringify(path) +
        ')throw Error("wrong view");if(v.isSaveInProgress()||v.semaphores.dirty||v.semaphores.isEditingText)throw Error("busy");leaf.detach();return await Promise.resolve("closed")';
      const closed = execFileSync(
        process.env.OBSIDIAN_BIN,
        ["vault=" + process.env.OBSIDIAN_VAULT_ID, "eval", "code=" + code],
        { encoding: "utf8", windowsHide: true },
      );
      assert.match(closed, /=> closed/);
      await run("open_drawing", { path });
      const reopened = await run("read_drawing", { path, source: "live" });
      assert.equal(
        reopened.data.elements.find((e) => e.id === label.id).text,
        "Проверено",
      );
      const after = await run("read_drawing", { path, source: "disk" });
      assert.deepEqual(
        after.data.elements.map((e) => e.id),
        read.data.elements.map((e) => e.id),
      );
    }
    await run("export_preview", {
      path,
      out: out.replace(".png", ".svg"),
      source: "disk",
      requestId: base + "-svg",
    });
    await run("export_preview", {
      path,
      out,
      inline: true,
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
