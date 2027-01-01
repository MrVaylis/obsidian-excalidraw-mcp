import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { fresh, connect, bytes } from "./client.mjs";
import { boundedReview } from "./review.mjs";

const client = await connect();
const path = fresh();
const call = (name, args = {}) => client.run(name, { path, ...args });

async function patch(operations) {
  const { data } = await call("read_drawing", { source: "live" });
  return (
    await call("apply_edits", {
      expectedRevision: data.revision,
      requestId: randomUUID(),
      operations,
    })
  ).data;
}

async function inspect(stage) {
  for (const format of ["png", "svg"]) {
    const out = path + "-" + stage + "." + format;
    await call("export_preview", {
      requestId: randomUUID(),
      out,
      source: "disk",
    });
    const raw = await bytes(out);
    if (format === "svg") assert.match(raw.toString(), /<path[^>]+C/);
  }
  const result = await call("inspect_drawing");
  console.log("STAGE", stage, path, result.defects);
  return result;
}

try {
  await call("create_graph", {
    nodes: [{ id: "head", label: "Проверка изгиба" }],
    edges: [],
    requestId: randomUUID(),
  });
  const { idMap } = await patch([
    {
      op: "add",
      elements: [
        {
          id: "wave",
          type: "line",
          roundness: { type: 2 },
          x: 10,
          y: 145,
          points: [
            [0, 0],
            [100, 100],
            [200, 100],
            [300, 0],
          ],
          strokeColor: "#1864ab",
          strokeWidth: 2,
          roughness: 0,
        },
        {
          id: "block",
          type: "rectangle",
          x: 155,
          y: 254,
          width: 10,
          height: 7,
          roughness: 0,
          strokeColor: "#c92a2a",
          fillStyle: "solid",
          backgroundColor: "#ffc9c9",
        },
      ],
    },
  ]);
  const before = await inspect("before");
  assert.deepEqual(before.defects, ["route " + idMap.wave + " " + idMap.block]);
  const unchanged = await boundedReview((attempt) =>
    attempt ? inspect("unchanged") : before,
  );
  assert.equal(unchanged.status, "no-progress");
  assert.deepEqual(unchanged.defects, before.defects);
  const after = await boundedReview(async (attempt) => {
    if (!attempt) return before;
    await patch([{ op: "update", id: idMap.block, set: { y: 275 } }]);
    return inspect("after");
  });
  assert.equal(after.status, "clear");
  assert.deepEqual(after.defects, []);
  assert.notDeepEqual(
    await bytes(path + "-after.png"),
    await bytes(path + "-before.png"),
  );
  console.log("PASS");
} finally {
  await client.close();
}
