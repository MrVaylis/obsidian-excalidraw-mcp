import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFile,
  mkdtemp,
  realpath,
  mkdir,
  rm,
  readdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { contracts, digest } from "../dist/guard.js";
import { parse, native } from "../dist/native.js";
import { route, note } from "../dist/adapter.js";
const text = (p) => readFile(p, "utf8");
test("v1 write schemas match reviewed plugin contracts", async () => {
  for (const [command, hash] of Object.entries(contracts)) {
    const schema = JSON.parse(await text("test/schemas/" + command + ".json"));
    assert.equal(digest(schema), hash);
    assert.equal(schema.properties.command.const, command);
    schema.required.push("extra");
    assert.notEqual(digest(schema), hash);
  }
});
test("reject malformed receipts and unknown versions", () => {
  const value = {
    apiVersion: 1,
    command: "apply",
    ok: true,
    requestId: "x",
    status: "completed",
    persistence: "saved",
    mutation: "applied",
  };
  for (const patch of [
    { apiVersion: 2 },
    { ok: "yes" },
    { status: "other" },
    { mutation: undefined },
  ])
    assert.throws(() => parse("apply", JSON.stringify({ ...value, ...patch })));
  for (const patch of [
    { status: "pending" },
    { mutation: "not-applied" },
    { ok: null },
  ])
    assert.ok(parse("apply", JSON.stringify({ ...value, ...patch })).failed);
});
test("missing launcher leaves no input", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "ea-")));
  await mkdir(join(dir, ".obsidian"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.OBSIDIAN_VAULT_PATH = dir;
  process.env.OBSIDIAN_BIN = join(dir, "missing");
  await assert.rejects(native("create", { requestId: "x" }), {
    code: "ENOENT",
  });
  assert.deepEqual(await readdir(dir), [".obsidian"]);
});
test("route and embed boundaries", () => {
  const c = {
    id: "a",
    points: [
      [0, 0],
      [12, 44],
    ],
    curved: true,
  };
  route.parse(c);
  for (const points of [
    [
      [2, 2],
      [4, 4],
    ],
    [[0, 0]],
    [
      [0, 0],
      [0, 0],
    ],
  ])
    assert.throws(() => route.parse({ ...c, points }));
  const n = { note: "Maps/Test.md", x: 0, y: 0, width: 400, height: 200 };
  note.parse(n);
  for (const path of [
    "../x.md",
    "a.excalidraw.md",
    "https://example.org/a.md",
    ".obsidian/a.md",
    "a#b.md",
  ])
    assert.throws(() => note.parse({ ...n, note: path }));
  assert.throws(() =>
    note.parse({ ...n, anchor: { kind: "block", value: "a#" } }),
  );
});
test("skill and example clients", async () => {
  const skill = await text("skills/obsidian-excalidraw/SKILL.md");
  assert.match(skill, /^---\r?\nname: obsidian-excalidraw\r?\ndescription: .+/);
  for (const word of [
    "selection",
    "sync_graph",
    "receipt",
    "export_preview",
    "gitlink",
  ])
    assert.ok(skill.includes(word));
  const claude = JSON.parse(await text("examples/claude.json")).mcpServers
    .board;
  const open = JSON.parse(await text("examples/opencode.json")).mcp.board;
  assert.deepEqual(claude.env, open.environment);
  assert.deepEqual([claude.command, ...claude.args], open.command);
  const config = await text("examples/codex.toml");
  for (const key of Object.keys(claude.env)) assert.ok(config.includes(key));
});
