import assert from "node:assert/strict";
import { mkdtemp, realpath, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { edit } from "../dist/editor.js";
import { relative, safePath } from "../dist/guard.js";
import { inspect } from "../dist/scene.js";

const box = { x: 0, y: 0, id: "b", type: "rectangle", width: 100, height: 100 };
const shapes = ["rectangle", "ellipse", "diamond"].map((type) => ({
  ...box,
  type,
}));
for (const e of [
  ...shapes,
  { type: "text", text: "Тест" },
  { type: "frame", children: ["x"] },
  ...["line", "arrow"].map((type) => ({
    type,
    points: [
      [0, 0],
      [5, 4],
    ],
  })),
]) {
  test(e.type, () => {
    const op = { op: "add", elements: [{ x: 0, y: 0, id: "b", ...e }] };
    edit.parse(op);
    op.elements[0].id = "../";
    assert.throws(() => edit.parse(op));
  });
}
for (const op of [
  { op: "group", ids: ["a", "b"] },
  { op: "ungroup", ids: ["a", "b"], groupId: "x" },
  { op: "image", asset: "x.png", id: "a", x: 0, y: 0 },
  { op: "connect", from: "a", to: "b" },
  {
    op: "update",
    id: "a",
    set: { width: 50, x: 1, strokeColor: "#333333", link: "[[A]]" },
  },
]) {
  test(op.op, () => {
    edit.parse(op);
    assert.throws(() => edit.parse({ ...op, unknown: true }));
  });
}

test("reject unsafe operations", () => {
  for (const op of [
    { op: "clear" },
    { op: "group", ids: ["x", "x"] },
    { op: "connect", from: "a", to: "a" },
    { op: "update", id: "x", set: { points: [] } },
    { op: "image", asset: "../x.png", id: "a", x: 0, y: 0 },
  ])
    assert.throws(() => edit.parse(op));
});

test("detect damaged scenes", () => {
  const label = { ...box, type: "text", containerId: "b", id: "l" };
  const parent = { ...box, boundElements: [{ id: "l" }] };
  assert.deepEqual(inspect([parent, label]).defects, []);
  const line = {
    id: "a",
    type: "arrow",
    x: -10,
    y: 50,
    points: [
      [0, 0],
      [150, 0],
    ],
  };
  const result = inspect([
    parent,
    { ...label, x: 10 },
    { ...box, id: "c" },
    line,
    {
      ...line,
      id: "d",
      x: 30,
      y: -10,
      points: [
        [0, 0],
        [0, 120],
      ],
    },
  ]);
  for (const kind of ["overflow", "overlap", "binding", "route"])
    assert.ok(result.defects.some((d) => d.startsWith(kind)));
  assert.equal(result.crossings.length, 1);
});

test("reject junction and device paths", async (t) => {
  for (const p of [
    "CON.png",
    "a/..",
    "a/.obsidian/x",
    "d:/x",
    "a/COM1.txt",
    "a:b",
    "a /x",
  ])
    assert.throws(() => relative.parse(p));
  const dir = await realpath(await mkdtemp(join(tmpdir(), "ea-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await symlink(tmpdir(), join(dir, "alias"), "junction");
  await assert.rejects(safePath(dir, "alias/file"));
});

test("line bounds include intermediate bends and negative offsets", async () => {
  const { normalizeEdit } = await import("../dist/editor.js");
  const item = {
    type: "line",
    id: "a",
    x: 20,
    y: 10,
    points: [
      [0, 0],
      [45, -70],
      [380, 30],
    ],
  };
  const op = normalizeEdit(edit.parse({ op: "add", elements: [item] }));
  assert.deepEqual(op.elements[0], { ...item, width: 380, height: 100 });
});
