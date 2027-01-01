import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

test("documentation uses lowercase paths and valid local references", async () => {
  const docs = new URL("../docs/", import.meta.url);
  const files = await readdir(docs);
  for (const name of [
    "readme.md",
    "architecture.md",
    "backlog.md",
    "capabilities.md",
    "setup.md",
  ])
    assert.ok(files.includes(name), name);
  assert.ok(!files.includes("todo.md"));
  for (const name of files.filter((f) => f.endsWith(".md"))) {
    assert.equal(name, name.toLowerCase());
    const file = new URL(name, docs);
    const markdown = await readFile(file, "utf8");
    for (const [, target] of markdown.matchAll(/\]\(([^)]+)\)/g)) {
      const link = new URL(target, file);
      if (link.protocol === "file:") await access(link);
    }
  }
});
