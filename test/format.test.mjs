import assert from "node:assert/strict";
import { test } from "node:test";

import { drawingFormat, plainSaveCommand } from "../dist/format.js";

test("recognize drawing encoding from its own section only", () => {
  for (const nl of ["\n", "\r\n"]) {
    const plain = [
      "## Drawing",
      "`".repeat(3) + "json",
      "{}",
      "`".repeat(3),
    ].join(nl);
    assert.equal(drawingFormat(plain), "json");
    assert.equal(
      drawingFormat(plain.replace("json", "compressed-json")),
      "compressed-json",
    );
    assert.equal(drawingFormat("## Notes" + nl + plain.slice(11)), undefined);
    assert.equal(drawingFormat(plain + nl + plain), undefined);
  }
});

test("plain save must target a matching file and revision", () => {
  const file = "UI.excalidraw.md";
  const target = { path: file, viewId: "a" };
  assert.throws(() => plainSaveCommand(file, { target }));
  assert.throws(() =>
    plainSaveCommand(file, {
      target: { ...target, path: "other" },
      revision: "v1",
    }),
  );
  const script = plainSaveCommand(file, { target, revision: "v1" });
  assert.ok(!script.includes(file));
  assert.match(script, /PLAIN_VIEW_CHANGED/);
});
