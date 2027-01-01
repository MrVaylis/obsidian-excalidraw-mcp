import assert from "node:assert/strict";
import { test } from "node:test";

import { diff } from "../dist/sync.js";

function fixture() {
  const graph = {
    nodes: [
      { id: "a", label: "One" },
      { id: "b", label: "Two" },
    ],
    edges: [{ id: "ab", from: "a", to: "b" }],
    direction: "DOWN",
  };
  const state = {
    graph,
    map: { a: "A", b: "B", ab: "E" },
    labels: { a: "TA", b: "TB" },
  };
  const items = [];
  for (const node of graph.nodes) {
    const id = state.map[node.id];
    items.push({
      id,
      type: "rectangle",
      x: 0,
      y: 0,
      width: 300,
      height: 100,
      groupIds: [],
      boundElements: [{ id: "T" + id }, { id: "E" }],
    });
    items.push({
      id: "T" + id,
      type: "text",
      text: node.label,
      containerId: id,
      groupIds: [],
      x: 12,
      width: 40,
    });
  }
  items.push({
    id: "E",
    type: "arrow",
    groupIds: [],
    startBinding: { elementId: "A" },
    endBinding: { elementId: "B" },
    x: 0,
    width: 10,
  });
  const desired = { ...graph, nodes: [graph.nodes[0]], edges: [] };
  return { state, items, desired };
}

test("a removed branch lists the arrow, bound label and owned box exactly once", async () => {
  const { state, items, desired } = fixture();
  const delta = await diff(state, items, desired);
  assert.deepEqual(delta.remove, ["E", "TB", "B"]);
  assert.deepEqual(delta.operations, [{ op: "delete", ids: delta.remove }]);
});

test("manual dependencies and field conflicts protect removed branches", async () => {
  for (const patch of [
    { locked: true },
    { groupIds: ["manual"] },
    { frameId: "frame" },
    { link: "[[Manual]]" },
  ]) {
    const { state, items, desired } = fixture();
    Object.assign(items[2], patch);
    await assert.rejects(
      diff(state, items, desired),
      /NODE_DEPENDENCY|FIELD_CONFLICT/,
    );
  }
  const { state, items, desired } = fixture();
  items.push({
    id: "extra",
    groupIds: [],
    endBinding: { elementId: "A" },
    type: "arrow",
    startBinding: { elementId: "B" },
    x: 0,
    width: 1,
  });
  await assert.rejects(diff(state, items, desired), /UNMANAGED_DEPENDENCY/);
});

test("drift and duplicate ownership block plans", async () => {
  const { state, items, desired } = fixture();
  await assert.rejects(diff(state, items.slice(1), desired), /MAP_DRIFT/);
  state.map.b = "A";
  await assert.rejects(diff(state, items, desired), /MAP_DRIFT/);
});

test("manual geometry and unrelated edits yield an empty patch", async () => {
  const { state, items } = fixture();
  Object.assign(items[0], { x: -123, strokeColor: "#ff00ff" });
  items[1].text = "Local";
  assert.deepEqual(await diff(state, items, state.graph), {
    operations: [],
    remove: [],
  });
  const next = structuredClone(state.graph);
  next.nodes[0].label = "Remote";
  await assert.rejects(diff(state, items, next), /FIELD_CONFLICT/);
});
