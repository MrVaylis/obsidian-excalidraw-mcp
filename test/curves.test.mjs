import assert from "node:assert/strict";
import { test } from "node:test";

import { inspect } from "../dist/scene.js";

const path = {
  id: "wave",
  type: "line",
  x: 0,
  y: 0,
  points: [
    [0, 0],
    [100, 100],
    [200, 100],
    [300, 0],
  ],
};
const curve = { ...path, roundness: { type: 2 } };

function probe(y) {
  return { id: "probe", type: "rectangle", x: 145, y, width: 10, height: 6 };
}

test("a bend hits a box that the chord misses, and avoids a box on the chord", () => {
  assert.deepEqual(inspect([curve, probe(109)]).defects, ["route wave probe"]);
  assert.deepEqual(inspect([path, probe(109)]).defects, []);
  assert.deepEqual(inspect([curve, probe(97)]).defects, []);
  assert.deepEqual(inspect([path, probe(97)]).defects, ["route wave probe"]);
});

test("curve crossing is separate from route defects", () => {
  const line = {
    id: "vertical",
    type: "line",
    x: 147,
    y: 108,
    points: [
      [0, 0],
      [0, 14],
    ],
  };
  assert.deepEqual(inspect([curve, line]), {
    defects: [],
    crossings: ["wave vertical"],
  });
  assert.deepEqual(inspect([path, line]).crossings, []);
});

test("frame titles and child bounds use distinct regions", () => {
  const frame = {
    type: "frame",
    id: "f",
    name: "Section",
    x: 130,
    y: 125,
    width: 90,
    height: 60,
  };
  assert.deepEqual(inspect([frame, probe(109)]).defects, [
    "frame-title f probe",
  ]);
  assert.deepEqual(
    inspect([frame, { ...probe(133), frameId: "f" }]).defects,
    [],
  );
  assert.deepEqual(inspect([frame, { ...probe(183), frameId: "f" }]).defects, [
    "frame probe",
  ]);
  assert.deepEqual(inspect([frame, curve]).defects, ["route wave f"]);
});

test("a crossing at an exact subdivision vertex counts once; a tangent does not", () => {
  const vertical = {
    id: "v",
    type: "line",
    x: 150,
    y: 105,
    points: [
      [0, 0],
      [0, 20],
    ],
  };
  assert.deepEqual(inspect([curve, vertical]).crossings, ["wave v"]);
  assert.deepEqual(
    inspect([
      curve,
      {
        ...vertical,
        x: 130,
        y: 112.5,
        points: [
          [0, 0],
          [40, 0],
        ],
      },
    ]).crossings,
    [],
  );
});

test("bounded review returns diagnostics on no progress and caps improving retries", async () => {
  const { boundedReview } = await import("./review.mjs");
  for (const [counts, status] of [
    [[0], "clear"],
    [[2, 2], "no-progress"],
    [[2, 1], "limit"],
    [[1, 0], "clear"],
  ]) {
    let calls = 0;
    const r = await boundedReview(async (attempt) => {
      calls++;
      return { defects: Array(counts[attempt]).fill("route") };
    });
    assert.equal(r.status, status);
    assert.equal(calls, counts.length);
    assert.equal(r.defects.length, counts.at(-1));
  }
});
