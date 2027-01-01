import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  writeFile,
  readdir,
  readFile,
  copyFile,
  constants,
} from "node:fs/promises";
import { digest } from "../dist/guard.js";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fresh, connect, bytes } from "./client.mjs";
const path = fresh(),
  desired = {
    nodes: [
      { id: "a", label: "Начало" },
      { id: "b", label: "Ветка" },
    ],
    edges: [{ id: "ab", from: "a", to: "b" }],
  };
let client = await connect();
const call = (name, args) => client.run(name, { path, ...args });
const preview = () => call("sync_graph", { desired });
async function apply(replan = true) {
  await new Promise((resolve) => setTimeout(resolve, 750));
  try {
    const { confirm, remove } = await preview();
    return await call("sync_graph", {
      desired,
      confirm,
      allowDelete: remove,
      requestId: randomUUID(),
    });
  } catch (error) {
    if (replan && /STALE_REVISION|PLAN_MISMATCH/.test(error.message))
      return apply(false);
    throw error;
  }
}
try {
  const first = await apply();
  await call("open_drawing", {});
  await client.close();
  const dir = join(
    homedir(),
    ".obsidian-excalidraw-mcp",
    digest(resolve(process.env.OBSIDIAN_VAULT_PATH)),
  );
  const file = join(dir, digest(path) + ".json");
  const requestId = first.result.requestId;
  await writeFile(
    file + ".pending",
    JSON.stringify({ requestId, desired, command: "create", remove: [] }),
    { flag: "wx" },
  );
  client = await connect();
  await assert.rejects(preview(), /PENDING/);
  const recovered = await call("sync_graph", {
    desired,
    recover: true,
    requestId,
  });
  assert.deepEqual(recovered.idMap, first.idMap);
  const before = await bytes(path);
  assert.deepEqual((await preview()).operations, []);
  assert.deepEqual(before, await bytes(path));
  const edit = async (id, set) => {
    const live = await call("read_drawing", { source: "live" });
    await call("apply_edits", {
      requestId: randomUUID(),
      expectedRevision: live.data.revision,
      operations: [{ op: "update", id, set }],
    });
  };
  await edit(first.idMap.a, { x: -155, strokeColor: "#333333" });
  desired.nodes[1].label = "Название";
  const renamed = await apply();
  assert.deepEqual(first.idMap, renamed.idMap);
  const backup = (await readdir(dir)).find(
    (name) => name.startsWith(digest(path)) && name.endsWith(".bak"),
  );
  const restored = fresh();
  const dest = join(process.env.OBSIDIAN_VAULT_PATH, restored);
  await copyFile(join(dir, backup), dest, constants.COPYFILE_EXCL);
  assert.deepEqual(await bytes(restored), await readFile(join(dir, backup)));
  await assert.rejects(
    copyFile(join(dir, backup), dest, constants.COPYFILE_EXCL),
    { code: "EEXIST" },
  );
  const saved = await call("read_drawing", { source: "disk" });
  const root = saved.data.elements.find((e) => e.id === first.idMap.a);
  assert.equal(root.x, -155);
  assert.equal(root.strokeColor, "#333333");
  desired.nodes.push({ id: "c", label: "Лист" });
  desired.edges.push({ id: "bc", from: "b", to: "c" });
  await apply();
  desired.edges[1].from = "a";
  await apply();
  desired.edges.pop();
  await apply();
  await edit(first.labels.b, { text: "Вручную" });
  desired.nodes[1].label = "Конфликт";
  await assert.rejects(preview(), /FIELD_CONFLICT/);
  console.log("PASS");
} finally {
  await client.close();
}
