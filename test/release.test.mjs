import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { pluginReport } from "../scripts/plugin-report.mjs";

test("release monitor detects another stable version without changing the plugin", () => {
  const stable = { tag_name: "2.30.2", draft: false, prerelease: false };
  assert.equal(pluginReport(stable).changed, false);
  const newer = pluginReport({ ...stable, tag_name: "v2.31.0" });
  assert.equal(newer.changed, true);
  assert.match(newer.summary, /Repeat live acceptance/);
  for (const invalid of [
    { draft: true },
    { prerelease: true },
    { tag_name: "unknown" },
    { tag_name: "2.31.0-beta" },
  ])
    assert.throws(() => pluginReport({ ...stable, ...invalid }));
});

test("submodule examples keep path identities, pins and terminal states distinct", async () => {
  const { root, occurrences } = JSON.parse(
    await readFile("examples/submodules.json", "utf8"),
  );
  assert.equal(
    new Set(occurrences.map((o) => o.path)).size,
    occurrences.length,
  );
  const [first, other, cycle, missing] = occurrences;
  assert.equal(first.repo, other.repo);
  assert.equal(first.pin, other.pin);
  assert.notEqual(first.head, first.pin);
  assert.equal(other.branch, null);
  assert.equal(other.head, other.pin);
  assert.equal(cycle.repo, root.repo);
  assert.equal(cycle.pin, root.pin);
  assert.ok(cycle.path.startsWith(first.path + "/"));
  assert.equal(cycle.state, "cycle");
  assert.equal(missing.state, "inaccessible");
  assert.equal(missing.head, undefined);
});
