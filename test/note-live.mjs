import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { connect, fresh } from "./client.mjs";

const client = await connect(),
  path = fresh(),
  note = path.replace(".excalidraw.md", "-note.md");

try {
  await writeFile(
    join(process.env.OBSIDIAN_VAULT_PATH, note),
    "# Раздел\n\nТестовая ссылка. ^test-block\n",
    { flag: "wx" },
  );
  await client.run("create_graph", {
    path,
    nodes: [{ id: "a", label: "Заметка" }],
    edges: [],
    requestId: randomUUID(),
  });
  const read = async (source) =>
    (await client.run("read_drawing", { path, source })).data;
  const { revision } = await read("live");
  const result = await client.run("embed_note", {
    path,
    requestId: randomUUID(),
    expectedRevision: revision,
    change: { note, x: 360, y: 10, width: 420, height: 220 },
  });
  const disk = await read("disk");
  assert.equal(
    disk.elements.find((e) => e.id === result.data.id).type,
    "embeddable",
  );
  for (const [i, anchor] of [
    { kind: "heading", value: "Раздел" },
    { kind: "block", value: "test-block" },
    { kind: "block", value: "missing" },
  ].entries()) {
    const live = await read("live");
    const args = {
      path,
      requestId: randomUUID(),
      expectedRevision: live.revision,
      change: {
        note,
        anchor,
        x: 360,
        y: 260 + i * 240,
        width: 420,
        height: 220,
      },
    };
    if (i === 2) {
      await assert.rejects(client.run("embed_note", args), /BLOCK_MISSING/);
      assert.equal((await read("disk")).elements.length, live.elements.length);
      continue;
    }
    const saved = await client.run("embed_note", args);
    const item = (await read("disk")).elements.find(
      (e) => e.id === saved.data.id,
    );
    assert.ok(
      item.link.endsWith((i === 0 ? "#Раздел" : "#^test-block") + "]]"),
    );
  }
  console.log("PASS", path);
} finally {
  await client.close();
}
