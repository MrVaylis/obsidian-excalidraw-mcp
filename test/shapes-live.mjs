import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { connect, fresh } from "./client.mjs";

const client = await connect(),
  path = fresh();
const call = (name, args = {}) => client.run(name, { path, ...args });
const read = async (source = "live") =>
  (await call("read_drawing", { source })).data;

async function patch(...operations) {
  await new Promise((resolve) => setTimeout(resolve, 950));
  const { revision } = await read();
  return (
    await call("apply_edits", {
      requestId: randomUUID(),
      operations,
      expectedRevision: revision,
    })
  ).data;
}

try {
  await call("create_graph", {
    requestId: randomUUID(),
    nodes: [{ id: "start", label: "Пример" }],
    edges: [],
  });
  await call("open_drawing");
  const points = [
    [0, 0],
    [90, 65],
    [180, -20],
    [270, 70],
    [380, 0],
  ];
  const shapes = ["rectangle", "ellipse", "diamond"].map((type, i) => ({
    id: type,
    type,
    x: i * 220,
    y: 180,
    width: 150,
    height: 105,
  }));
  const elements = [
    ...shapes,
    { id: "caption", type: "text", text: "Размер шрифта", x: 390, y: 40 },
    { id: "line", type: "line", x: 40, y: 380, points },
    {
      id: "arrow",
      type: "arrow",
      x: 40,
      y: 530,
      points,
      roundness: { type: 2 },
    },
    {
      id: "frame",
      type: "frame",
      children: ["rectangle"],
      name: "Frame",
      x: 0,
      y: 150,
    },
  ];
  const { idMap } = await patch({ op: "add", elements });
  const update = (key, set) => ({ op: "update", id: idMap[key], set });
  function styleFor(element) {
    const style = { strokeColor: "#9c36b5", strokeWidth: 3 };
    if (element.type === "text") return { ...style, fontSize: 34 };
    if (shapes.includes(element)) return { ...style, width: 178, height: 120 };
    if (element.type === "frame") return { ...style, width: 207, height: 175 };
    return style;
  }
  await patch(
    ...elements.map((element) => update(element.id, styleFor(element))),
  );
  await new Promise((resolve) => setTimeout(resolve, 950));
  const revision = (await read()).revision;
  const change = {
    id: idMap.arrow,
    points: [
      [0, 0],
      [120, 90],
      [240, -40],
      [360, 90],
      [520, 0],
    ],
    curved: true,
  };
  const requestId = randomUUID();
  await call("reshape_path", { expectedRevision: revision, change, requestId });
  await client.run("receipt", { requestId, adapter: true });
  const converted = await call("edit_shape", {
    expectedRevision: (await read()).revision,
    requestId: randomUUID(),
    change: { id: idMap.ellipse, shape: "diamond" },
  });
  assert.equal(converted.data.id, idMap.ellipse);
  const saved = await read("disk");
  assert.equal(
    saved.elements.find((e) => e.id === idMap.ellipse).type,
    "diamond",
  );
  for (const e of elements) {
    const actual = saved.elements.find((a) => a.id === idMap[e.id]);
    assert.equal(actual.strokeColor, "#9c36b5", e.type);
    if (e.type === "text") assert.equal(actual.fontSize, 34);
    if (shapes.some((shape) => shape === e)) assert.equal(actual.width, 178);
    if (e.type === "arrow") {
      assert.equal(actual.roundness?.type, 2);
      assert.deepEqual(actual.points, change.points);
      assert.equal(actual.width, 520);
    }
  }
  assert.deepEqual(
    (await call("inspect_drawing")).defects.filter((d) =>
      d.startsWith("frame"),
    ),
    [],
  );
  await call("export_preview", { requestId: randomUUID(), source: "disk" });
  await patch({
    op: "add",
    elements: [
      {
        id: "sticker",
        type: "stickynote",
        x: 800,
        y: 400,
        width: 240,
        height: 200,
        label: { text: "Улика" },
      },
    ],
  });
  assert.ok((await read("disk")).elements.some((e) => e.text === "Улика"));
  console.log("PASS", path);
} finally {
  await client.close();
}
