import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { connect, fresh } from "./client.mjs";

const path = fresh();
const client = await connect();
const call = (name, args) => client.run(name, { path, ...args });
const read = async (source = "live") =>
  (await call("read_drawing", { source })).data;
const patch = async (op) =>
  call("apply_edits", {
    requestId: randomUUID(),
    expectedRevision: (await read()).revision,
    operations: [op],
  });

try {
  await call("create_graph", {
    nodes: [{ id: "a", label: "Group test" }],
    edges: [],
    requestId: randomUUID(),
  });
  await call("open_drawing", {});
  const before = await read();
  const result = await patch({
    op: "add",
    elements: [
      {
        id: "axis",
        type: "line",
        x: 80,
        y: 500,
        points: [
          [0, 0],
          [460, 0],
        ],
      },
      { id: "tmp", type: "ellipse", x: 200, y: 700, width: 120, height: 80 },
    ],
  });
  const ids = Object.values(result.data.idMap);
  const disk = await read("disk");
  assert.equal(
    disk.elements.find((e) => e.id === result.data.idMap.axis).width,
    460,
  );
  await patch({ op: "group", ids });
  const groupId = (await read()).elements.find((e) => e.id === ids[0])
    .groupIds[0];
  assert.ok(groupId);
  await patch({ op: "ungroup", ids, groupId });
  const req = { ids, expectedRevision: (await read()).revision };
  const preview = await call("delete_elements", req);
  await call("delete_elements", {
    ...req,
    requestId: randomUUID(),
    confirm: preview.confirm,
  });
  assert.deepEqual(
    (await read("disk")).elements.map((e) => e.id),
    before.elements.map((e) => e.id),
  );
  await assert.rejects(
    call("create_graph", {
      nodes: [{ id: "a", label: "test" }],
      edges: [],
      requestId: randomUUID(),
    }),
    /ALREADY_EXISTS/,
  );
  console.log("PASS");
} finally {
  await client.close();
}
