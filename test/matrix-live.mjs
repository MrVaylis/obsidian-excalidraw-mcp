import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { bytes, connect, fresh } from "./client.mjs";

const path = fresh();
const client = await connect();
const call = (name, args = {}) => client.run(name, { path, ...args });
const read = async (source = "live", args = {}) =>
  (await call("read_drawing", { source, ...args })).data;
const changes = async (operations, expectedRevision) =>
  call("apply_edits", {
    requestId: randomUUID(),
    expectedRevision: expectedRevision ?? (await read()).revision,
    operations,
  });

async function rejected(label, action, pattern) {
  const before = await bytes(path);
  await assert.rejects(action, pattern);
  assert.deepEqual(await bytes(path), before, label);
  console.log("REJECTED", label);
}
const adapter = async (name, change) =>
  call(name, {
    change,
    expectedRevision: (await read()).revision,
    requestId: randomUUID(),
  });

function invalidElement(item) {
  if (item.type === "frame") return { ...item, children: [] };
  if ("points" in item) return { ...item, points: [[0, 0]] };
  if (item.type === "text") return { ...item, text: "" };
  return { ...item, width: -1 };
}

async function createElements() {
  await call("create_graph", {
    requestId: randomUUID(),
    nodes: [{ id: "start", label: "Тест" }],
    edges: [],
  });
  const root = await read();
  const width = 180;
  const height = 90;
  const types = [
    "rectangle",
    "ellipse",
    "diamond",
    "text",
    "line",
    "arrow",
    "stickynote",
    "frame",
  ];
  const items = types.map((type, i) => {
    const base = { type, id: type, x: i * 220, y: 170 };
    if (type === "frame")
      return { ...base, x: 0, y: 150, children: ["rectangle"] };
    if (type === "text") return { ...base, text: "Метка" };
    if (type === "line" || type === "arrow")
      return {
        ...base,
        points: [
          [0, 0],
          [20, 70],
          [80, 40],
        ],
      };
    return { ...base, width, height, label: { text: type } };
  });
  for (const item of items) {
    const bad = invalidElement(item);
    await rejected(
      "add " + item.type,
      () => changes([{ op: "add", elements: [bad] }], root.revision),
      /Invalid|too_small|positive|minimum/i,
    );
  }
  const created = await changes([{ op: "add", elements: items }]);
  const ids = created.data.idMap;
  const disk = await read("disk");
  for (const item of items) {
    const e = disk.elements.find((t) => t.id === ids[item.id]);
    assert.ok(e, item.id);
    if (item.type !== "stickynote") assert.equal(e.type, item.type);
    if ("label" in item)
      assert.ok(
        disk.elements.some(
          (t) => t.containerId === e.id && t.text === item.label.text,
        ),
      );
  }

  return { ids, disk };
}

async function checkPagination(disk) {
  const first = await read("disk", { limit: 2 });
  const page = await read("disk", {
    limit: 2,
    offset: 2,
    revision: first.revision,
  });
  assert.deepEqual(
    [...first.elements, ...page.elements],
    disk.elements.slice(0, 4),
  );
  await rejected(
    "missing page revision",
    () => read("disk", { offset: 2 }),
    /REVISION_REQUIRED/,
  );
  await rejected(
    "wrong page revision",
    () => read("disk", { offset: 2, revision: "stale" }),
    /STALE_REVISION/,
  );
}

async function checkInvalidEdits(ids, revision) {
  const rejectOp = (label, op) =>
    rejected(
      label,
      () => changes([op], revision),
      /Invalid|too_small|positive|minimum|custom|unrecognized/i,
    );
  for (const set of [
    { x: "bad" },
    { height: -1 },
    { strokeColor: "bad" },
    { link: "external" },
    { fontSize: 0 },
    { text: "" },
    { points: [[0, 0]] },
  ]) {
    await rejectOp("update " + Object.keys(set)[0], {
      op: "update",
      id: ids.text,
      set,
    });
  }
  await rejectOp("connect", {
    op: "connect",
    from: ids.ellipse,
    to: ids.ellipse,
  });
  await rejectOp("group", { op: "group", ids: [ids.ellipse, ids.ellipse] });
  await rejectOp("ungroup", { op: "ungroup", ids: [ids.ellipse], groupId: "" });
  await rejectOp("image", {
    op: "image",
    id: "photo",
    asset: "../outside.png",
    x: 0,
    y: 0,
  });
  await rejected(
    "dependent deletion",
    () =>
      call("delete_elements", {
        ids: [ids.rectangle],
        expectedRevision: revision,
      }),
    /DEPENDENCY_OR_CLEAR/,
  );
  await rejected(
    "shape dependency",
    () => adapter("edit_shape", { id: ids.ellipse, shape: "diamond" }),
    /SHAPE_DEPENDENCY/,
  );
  await rejected(
    "wrong route type",
    () =>
      adapter("reshape_path", {
        id: ids.text,
        points: [
          [0, 0],
          [200, 100],
        ],
        curved: true,
      }),
    /UNSUPPORTED_ROUTE/,
  );
  await rejected(
    "wrong frame",
    () => adapter("edit_shape", { id: ids.line, detachFromFrame: ids.frame }),
    /FRAME_MISMATCH/,
  );
}

async function checkUpdates(ids) {
  const find = async (key) =>
    (await read("disk")).elements.find((e) => e.id === ids[key]);
  const patch = {
    x: 690,
    y: 470,
    fontSize: 32,
    strokeColor: "#123456",
    link: "[[Test#Section]]",
    text: "Новое имя",
  };
  const result = await changes([
    { op: "update", id: ids.text, set: patch },
    { op: "update", id: ids.diamond, set: { width: 200, height: 130 } },
    { op: "connect", id: "edge", from: ids.ellipse, to: ids.diamond },
  ]);
  const updated = await find("text");
  for (const [field, value] of Object.entries(patch))
    assert.equal(updated[field], value, field);
  const resized = await find("diamond");
  assert.equal(resized.width, 200);
  assert.equal(resized.height, 130);
  const edge = (await read("disk")).elements.find(
    (e) => e.id === result.data.idMap.edge,
  );
  assert.equal(edge.startBinding.elementId, ids.ellipse);
  assert.equal(edge.endBinding.elementId, ids.diamond);
  const change = {
    id: ids.line,
    points: [
      [0, 0],
      [70, 30],
      [160, -15],
    ],
    curved: true,
  };
  await adapter("reshape_path", change);
  assert.deepEqual((await find("line")).points, change.points);
}

async function checkImage() {
  const out = path + ".png";
  await call("export_preview", {
    requestId: randomUUID(),
    out,
    source: "disk",
    area: { x: 0, y: 0, width: 340, height: 130 },
    inline: true,
  });
  const image = await changes([
    { op: "image", id: "photo", asset: out, x: 100, y: 800 },
  ]);
  const picture = (await read("disk")).elements.find(
    (e) => e.id === image.data.idMap.photo,
  );
  assert.equal(picture.type, "image");
  assert.ok(picture.fileId);
}

async function checkWriteGuards(ids, revision) {
  await rejected(
    "stale edit",
    () =>
      changes(
        [{ op: "update", id: ids.text, set: { text: "oops" } }],
        revision,
      ),
    /STALE_REVISION/,
  );
  await rejected(
    "missing element",
    () => changes([{ op: "update", id: "missing", set: { x: 1 } }]),
    /NOT_FOUND|INVALID_INPUT/,
  );
}

async function checkGroups() {
  const added = await changes([
    {
      op: "add",
      elements: [
        {
          id: "free",
          type: "ellipse",
          x: -460,
          y: 500,
          width: 100,
          height: 90,
        },
        {
          id: "other",
          type: "diamond",
          x: -300,
          y: 500,
          width: 80,
          height: 70,
        },
        {
          id: "framed",
          type: "rectangle",
          x: -650,
          y: 500,
          width: 70,
          height: 60,
        },
        { id: "region", type: "frame", x: -670, y: 480, children: ["framed"] },
      ],
    },
  ]);
  const extra = added.data.idMap;
  const pair = [extra.free, extra.other];
  await changes([{ op: "group", ids: pair }]);
  const grouped = (await read("disk")).elements.filter((e) =>
    pair.includes(e.id),
  );
  const groupId = grouped[0].groupIds[0];
  assert.ok(
    groupId &&
      grouped.length === 2 &&
      grouped.every((e) => e.groupIds.includes(groupId)),
  );
  await rejected(
    "grouped deletion",
    async () =>
      call("delete_elements", {
        ids: pair,
        expectedRevision: (await read()).revision,
      }),
    /DEPENDENCY_OR_CLEAR/,
  );
  await changes([{ op: "ungroup", ids: pair, groupId }]);
  assert.ok(
    (await read("disk")).elements
      .filter((e) => pair.includes(e.id))
      .every((e) => e.groupIds.length === 0),
  );

  return { pair, extra };
}

async function checkShapeChanges(extra) {
  for (const shape of ["rectangle", "diamond", "ellipse"]) {
    await adapter("edit_shape", { id: extra.free, shape });
    assert.equal(
      (await read("disk")).elements.find((e) => e.id === extra.free).type,
      shape,
    );
  }
  assert.equal(
    (await read("disk")).elements.find((e) => e.id === extra.framed).frameId,
    extra.region,
  );
  await adapter("edit_shape", {
    id: extra.framed,
    detachFromFrame: extra.region,
  });
  assert.equal(
    (await read("disk")).elements.find((e) => e.id === extra.framed).frameId,
    null,
  );
}

async function checkDeletion(pair) {
  const req = { ids: pair, expectedRevision: (await read()).revision };
  const control = await bytes(path);
  const preview = await call("delete_elements", req);
  assert.deepEqual(await bytes(path), control);
  await rejected(
    "wrong deletion digest",
    () =>
      call("delete_elements", {
        ...req,
        requestId: randomUUID(),
        confirm: "wrong",
      }),
    /CONFIRMATION_REQUIRED/,
  );
  const remaining = (await read("disk")).elements
    .filter((e) => !pair.includes(e.id))
    .map((e) => e.id);
  await call("delete_elements", {
    ...req,
    requestId: randomUUID(),
    confirm: preview.confirm,
  });
  assert.deepEqual(
    (await read("disk")).elements.map((e) => e.id),
    remaining,
  );
}

try {
  const { ids, disk } = await createElements();
  await checkPagination(disk);
  const { revision } = await read();
  await checkInvalidEdits(ids, revision);
  await checkUpdates(ids);
  await checkImage();
  await checkWriteGuards(ids, revision);
  const { pair, extra } = await checkGroups();
  await checkShapeChanges(extra);
  await checkDeletion(pair);
  console.log("PASS", path);
} finally {
  await client.close();
}
