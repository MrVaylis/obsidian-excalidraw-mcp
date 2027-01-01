import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { stat, readdir, readFile, copyFile, constants } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { digest } from "../dist/guard.js";
import { fresh, connect, bytes } from "./client.mjs";

function semantic({ version, versionNonce, updated, ...fields }) {
  return fields;
}

const path = fresh();
const desired = {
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
const dir = join(
  homedir(),
  ".obsidian-excalidraw-mcp",
  digest(resolve(process.env.OBSIDIAN_VAULT_PATH)),
);
const file = join(dir, digest(path) + ".json");
const edit = async (id, set) => {
  const live = await call("read_drawing", { source: "live" });
  await call("apply_edits", {
    requestId: randomUUID(),
    expectedRevision: live.data.revision,
    operations: [{ op: "update", id, set }],
  });
};

async function verifyRecovery(first) {
  const oldMap = await readFile(file);
  await client.close();
  client = await connect(["--import", "./test/interrupt-map.mjs"]);
  desired.nodes[0].label = "После сбоя";
  const requestId = randomUUID();
  const plan = await preview();
  await assert.rejects(
    call("sync_graph", { desired, confirm: plan.confirm, requestId }),
    /closed|disconnected/i,
  );
  await client.close();
  assert.deepEqual(await readFile(file), oldMap);
  const journal = JSON.parse(await readFile(file + ".pending", "utf8"));
  assert.equal(journal.requestId, requestId);
  client = await connect();
  const receipt = await client.run("receipt", { requestId });
  assert.equal(receipt.persistence, "saved");
  assert.equal(receipt.mutation, "applied");
  const persisted = await call("read_drawing", { source: "disk" });
  assert.equal(
    persisted.data.elements.find((e) => e.id === first.labels.a).text,
    desired.nodes[0].label,
  );
  await assert.rejects(preview(), /PENDING/);
  const recovery = { desired, recover: true, requestId };
  await assert.rejects(
    call("sync_graph", { ...recovery, desired: { ...desired, edges: [] } }),
    /PENDING/,
  );
  const recovered = await call("sync_graph", recovery);
  assert.deepEqual(recovered.idMap, first.idMap);
  assert.deepEqual(recovered.labels, first.labels);
  await assert.rejects(stat(file + ".pending"), { code: "ENOENT" });
  assert.equal(
    JSON.parse(await readFile(file, "utf8")).graph.nodes[0].label,
    "После сбоя",
  );
  await client.close();
  client = await connect();
  const before = await bytes(path);
  assert.deepEqual((await preview()).operations, []);
  assert.deepEqual(before, await bytes(path));
}

async function restoreBackup() {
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

  return restored;
}

async function changeBranch() {
  desired.nodes.push({ id: "c", label: "Лист" });
  desired.edges.push({ id: "bc", from: "b", to: "c" });
  const branched = await apply();
  desired.edges[1].from = "a";
  await apply();
  desired.edges.pop();
  await apply();
  desired.nodes.pop();
  const deletion = await preview();
  assert.deepEqual(
    deletion.remove.sort(),
    [branched.idMap.c, branched.labels.c].sort(),
  );
  const control = await bytes(path);
  await assert.rejects(
    call("sync_graph", {
      desired,
      confirm: deletion.confirm,
      allowDelete: [branched.idMap.c],
      requestId: randomUUID(),
    }),
    /PLAN_MISMATCH/,
  );
  assert.deepEqual(await bytes(path), control);
  await apply();

  return deletion;
}

try {
  const first = await apply();
  await call("open_drawing", {});

  await verifyRecovery(first);
  const manual = await call("apply_edits", {
    requestId: randomUUID(),
    expectedRevision: (await call("read_drawing", { source: "live" })).data
      .revision,
    operations: [
      {
        op: "add",
        elements: [
          {
            id: "extra",
            type: "ellipse",
            x: -600,
            y: 100,
            width: 120,
            height: 80,
          },
        ],
      },
    ],
  });
  const manualId = manual.data.idMap.extra;
  const snapshot = async () =>
    (await call("read_drawing", { source: "disk" })).data.elements;
  const untouched = (await snapshot()).find((e) => e.id === manualId);
  assert.ok(untouched);
  await edit(first.idMap.a, { x: -155, strokeColor: "#333333" });
  desired.nodes[1].label = "Название";
  const renamed = await apply();
  assert.deepEqual(first.idMap, renamed.idMap);

  const restored = await restoreBackup();
  const saved = await call("read_drawing", { source: "disk" });
  const root = saved.data.elements.find((e) => e.id === first.idMap.a);
  assert.equal(root.x, -155);
  assert.equal(root.strokeColor, "#333333");

  const deletion = await changeBranch();
  const final = await snapshot();
  assert.ok(final.every((e) => !deletion.remove.includes(e.id)));
  assert.deepEqual(
    semantic(final.find((e) => e.id === manualId)),
    semantic(untouched),
  );
  assert.deepEqual(
    final
      .filter((e) => [first.idMap.a, first.idMap.b].includes(e.id))
      .map((e) => [e.id, e.x, e.y, e.strokeColor]),
    saved.data.elements
      .filter((e) => [first.idMap.a, first.idMap.b].includes(e.id))
      .map((e) => [e.id, e.x, e.y, e.strokeColor]),
  );
  const restoredRead = await client.run("read_drawing", {
    path: restored,
    source: "disk",
  });
  assert.ok(
    restoredRead.data.elements.some(
      (e) => e.id === first.labels.b && e.text === "Ветка",
    ),
  );
  assert.deepEqual((await preview()).operations, []);
  await edit(first.labels.b, { text: "Вручную" });
  desired.nodes[1].label = "Конфликт";
  await assert.rejects(preview(), /FIELD_CONFLICT/);
  console.log("PASS");
} finally {
  await client.close();
}
