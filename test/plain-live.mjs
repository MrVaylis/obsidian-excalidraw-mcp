import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { drawingFormat } from "../dist/format.js";
import { bytes, connect, fresh } from "./client.mjs";
import { closeTestTab, savePlain, saveAgain } from "./view.mjs";

const client = await connect();
const path = fresh();
const call = (name, args = {}) => client.run(name, { path, ...args });
const read = async (source) => (await call("read_drawing", { source })).data;
const encoding = async () =>
  drawingFormat((await bytes(path)).toString("utf8"));

try {
  const created = await call("create_graph", {
    requestId: randomUUID(),
    nodes: [
      { id: "a", label: "Пример" },
      { id: "b", label: "Связь" },
    ],
    edges: [{ from: "a", to: "b" }],
  });
  savePlain(path);
  assert.equal(await encoding(), "json");
  const base = await read("disk");
  const label = base.elements.find(
    (e) => e.containerId === created.data.idMap.a,
  );
  const live = await read("live");
  const result = await call("apply_edits", {
    requestId: randomUUID(),
    expectedRevision: live.revision,
    operations: [{ op: "update", id: label.id, set: { text: "Проверено Ω" } }],
  });
  assert.equal(result.drawingFormat, "json");
  assert.equal(await encoding(), "json");
  closeTestTab(path);
  await call("open_drawing");
  saveAgain(path);
  assert.equal(await encoding(), "json");
  const after = await read("disk");
  assert.deepEqual(
    after.elements.map((e) => e.id),
    base.elements.map((e) => e.id),
  );
  assert.equal(
    after.elements.find((e) => e.id === label.id).text,
    "Проверено Ω",
  );
  console.log("PASS", path);
} finally {
  await client.close();
}
