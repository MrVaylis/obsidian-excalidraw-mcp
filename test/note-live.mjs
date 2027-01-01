import { connect, fresh } from "./client.mjs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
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
  console.log("PASS", path);
} finally {
  await client.close();
}
