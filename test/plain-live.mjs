import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bytes, connect, fresh } from "./client.mjs";
import { drawingFormat } from "../dist/format.js";

const client = await connect();
const path = fresh();
const call = (name, args = {}) => client.run(name, { path, ...args });
const read = async (source) => (await call("read_drawing", { source })).data;
const encoding = async () =>
  drawingFormat((await bytes(path)).toString("utf8"));
function testView(action) {
  const encoded = Buffer.from(path).toString("base64");
  const command = `const path=new TextDecoder().decode(Uint8Array.from(atob("${encoded}"),c=>c.charCodeAt(0)));const leaf=app.workspace.activeLeaf;const view=leaf.view;if(view.file?.path!==path||view.isSaveInProgress()||view.semaphores.isEditingText)throw Error("wrong or busy view");${action};return await Promise.resolve("verified")`;
  const out = execFileSync(
    process.env.OBSIDIAN_BIN,
    ["vault=" + process.env.OBSIDIAN_VAULT_ID, "eval", "code=" + command],
    { windowsHide: true, encoding: "utf8" },
  );
  assert.match(out, /=> verified/);
}
try {
  const created = await call("create_graph", {
    requestId: randomUUID(),
    nodes: [
      { id: "a", label: "Пример" },
      { id: "b", label: "Связь" },
    ],
    edges: [{ from: "a", to: "b" }],
  });
  testView(
    "view.excalidrawData.disableCompression=true;view.setDirty();await view.save(true,true,true)",
  );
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
  testView('if(view.semaphores.dirty)throw Error("unsaved");leaf.detach()');
  await call("open_drawing");
  testView("view.setDirty();await view.forceSave()");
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
