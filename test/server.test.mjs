import assert from "node:assert/strict";
import {
  realpath,
  mkdtemp,
  mkdir,
  copyFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import { parse } from "../dist/native.js";

const graph = JSON.parse(await readFile("examples/graph.json", "utf8"));
const ok = {
  apiVersion: 1,
  command: "apply",
  requestId: "a",
  status: "completed",
  ok: true,
  mutation: "applied",
  persistence: "saved",
};

test("save receipt checks", () => {
  assert.equal(parse("apply", JSON.stringify(ok), "a").failed, false);
  for (const persistence of ["unknown", "unsaved", "not-applicable"])
    assert.equal(
      parse("apply", JSON.stringify({ ...ok, persistence }), "a").failed,
      true,
    );
  assert.throws(() => parse("apply", JSON.stringify(ok), "wrong"));
  assert.throws(() => parse("result", JSON.stringify(ok), "wrong"));
  assert.throws(() => parse("read", JSON.stringify(ok)));
  assert.throws(() => parse("apply", "not json"));
});

test("MCP stdio session", async (t) => {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "vault with spaces ")),
  );
  await mkdir(join(dir, ".obsidian"));
  const bin = join(dir, "fake-cli.cjs");
  await copyFile(new URL("./fixtures/cli.cjs", import.meta.url), bin);
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["dist/index.js"],
      env: {
        ...process.env,
        OBSIDIAN_VAULT_PATH: dir,
        OBSIDIAN_BIN: bin,
        OBSIDIAN_VAULT_ID: "Test vault",
      },
    }),
  );
  await t.test(
    "skill available through initialization and a fixed MCP resource",
    async () => {
      const expected = await readFile(
        "skills/obsidian-excalidraw/SKILL.md",
        "utf8",
      );
      assert.equal(client.getInstructions(), expected);
      const { resources } = await client.listResources();
      assert.equal(resources.length, 1);
      const { contents } = await client.readResource({ uri: resources[0].uri });
      assert.ok("text" in contents[0]);
      assert.equal(contents[0].text, expected);
      await assert.rejects(
        client.readResource({ uri: "skill://obsidian-excalidraw/other" }),
      );
    },
  );
  const call = (name, args) => client.callTool({ name, arguments: args });
  const read = (r) => JSON.parse(r.content[0].text);
  const path = "Maps/Карта 1.excalidraw.md",
    requestId = "a";
  await t.test("all tools have Codex-compatible array schemas", async () => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 15);
    function visit(schema) {
      if (!schema || typeof schema !== "object") return;
      assert.equal(
        Array.isArray(schema.items),
        false,
        "tuple syntax hides tools in Codex",
      );
      for (const child of Object.values(schema)) visit(child);
    }
    for (const tool of tools) visit(tool.inputSchema);
    for (const name of ["reshape_path", "apply_edits"]) {
      const schema = tools.find((t) => t.name === name).inputSchema;
      assert.match(JSON.stringify(schema), /"minItems":2/);
    }
  });
  await t.test("layout links and arrow bindings", async () => {
    const result = await call("plan_graph", graph);
    assert.ok(!result.isError, result.content[0].text);
    const a = read(result);
    assert.equal(a.length, 5);
    assert.equal(a[0].link, "[[Portfolio]]");
    assert.equal(a[3].start.id, "root");
    assert.equal(a[4].end.id, "b");
    assert.deepEqual(read(await call("plan_graph", graph)), a);
  });
  await t.test("reject invalid graph and paths", async () => {
    for (const g of [
      { ...graph, nodes: [...graph.nodes, graph.nodes[0]] },
      { ...graph, edges: [{ from: "root", to: "missing" }] },
    ])
      assert.ok((await call("plan_graph", g)).isError);
    for (const path of [
      "../test.excalidraw.md",
      "a.md",
      "/x.excalidraw.md",
      "C:/x.excalidraw.md",
    ])
      assert.ok((await call("read_drawing", { path })).isError);
    assert.ok(
      (await call("apply_edits", { path, requestId, operations: [] })).isError,
    );
  });
  await t.test("40-node layout", async () => {
    const nodes = Array.from({ length: 40 }, (_, i) => ({
      id: "n" + i,
      label: "Репозиторий " + i,
    }));
    const edges = nodes
      .slice(1)
      .map((n, i) => ({ from: "n" + Math.floor(i / 4), to: n.id }));
    const a = read(await call("plan_graph", { nodes, edges }));
    assert.equal(a.length, 79);
    for (const x of a.slice(0, 40))
      for (const y of a.slice(0, 40))
        if (x !== y)
          assert.ok(
            Math.abs(x.x - y.x) >= x.width || Math.abs(x.y - y.y) >= x.height,
          );
  });
  await t.test(
    "native CLI contract",

    async () => {
      const edit = {
        path,
        requestId,
        expectedRevision: "fresh",
        operations: [{ op: "update", id: "a", set: { text: "Пример" } }],
      };
      for (const [name, args] of Object.entries({
        status: {},
        create_graph: { path, requestId, ...graph },
        read_drawing: { path },
        selection: { path },
        apply_edits: edit,
        export_preview: { path, requestId, out: "Maps/P.png" },
        receipt: { requestId },
      })) {
        const r = await call(name, args);
        assert.ok(!r.isError, r.content[0].text);
        if (name === "create_graph")
          assert.equal(read(r).data.elements.length, 5);
        if (name === "export_preview") {
          assert.equal(read(r).data.overwrite, false);
          assert.equal(read(r).data.theme, "dark");
          const light = await call(name, { ...args, theme: "light" });
          assert.equal(read(light).data.theme, "light");
        }
      }
      const r = await call("apply_edits", { ...edit, expectedRevision: "old" });
      assert.ok(r.isError);
      assert.equal(read(r).error.code, "STALE_REVISION");
      assert.deepEqual((await readdir(dir)).sort(), [
        ".obsidian",
        "fake-cli.cjs",
      ]);
    },
  );
});
