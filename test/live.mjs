import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { startClient } from "./client.mjs";
import { selectFirst, closeTestTab } from "./view.mjs";

const client = await startClient("acceptance");

async function run(name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(result.content[0].text);
  if (args.inline) assert.equal(result.content[1]?.type, "image");
  const payload = JSON.parse(result.content[0].text);
  console.log(name, JSON.stringify(payload));
  return payload;
}

try {
  const status = await run("status", {});
  assert.equal(status.data.ready, true);
  if (process.argv.includes("--create")) {
    const folder = process.env.EA_TEST_FOLDER;
    assert.ok(folder);
    const base = "ea-smoke-" + randomUUID();
    const path = folder + "/" + base + ".excalidraw.md";
    const out = folder + "/" + base + ".png";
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
      selectFirst(path);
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
      closeTestTab(path);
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
  await client.close();
}
