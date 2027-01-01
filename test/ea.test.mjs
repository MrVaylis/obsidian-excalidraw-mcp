import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { editCommand } from "../dist/ea.js";
import { plainSaveCommand } from "../dist/format.js";

const path = "Demo.excalidraw.md";
const revision = "session:active:1:2";

// Проверяем именно текст команды после компиляции и сериализации функций.
function fixture(item, options = {}) {
  const events = [];
  const view = {
    file: { path },
    semaphores: {},
    excalidrawData: { disableCompression: false },
    isSaveInProgress: () => false,
    forceSave: async () => events.push("force"),
    setDirty: () => events.push("dirty"),
    save: async () =>
      events.push(view.excalidrawData.disableCompression ? "plain" : "normal"),
  };
  const activeLeaf = { id: "active", view };
  class Automation {
    async executeCLI() {
      return { ok: true, data: { revision: options.revision ?? revision } };
    }
    getViewElements() {
      return [item];
    }
    copyViewElementsToEAforEditing() {
      events.push("copy");
    }
    getElement() {
      return item;
    }
    addEmbeddable() {
      return item.id;
    }
    async addElementsToView() {
      events.push("apply");
      return !options.fail;
    }
    destroy() {
      events.push("destroy");
    }
  }
  const context = {
    TextDecoder,
    atob,
    ExcalidrawAutomate: new Automation(),
    app: {
      vault: { getFileByPath: () => ({}) },
      metadataCache: {
        getFileCache: () => ({
          headings: [{ heading: "Раздел" }],
          blocks: { block: true },
        }),
      },
      workspace: { activeLeaf, getLeavesOfType: () => [activeLeaf] },
    },
  };
  return {
    events,
    view,
    run(change) {
      return runInNewContext(
        editCommand({
          path,
          expectedRevision: revision,
          requestId: "demo",
          change,
        }),
        context,
      );
    },
    save() {
      const code = plainSaveCommand(path, {
        target: { path, viewId: "active" },
        revision,
      });
      return runInNewContext(code.slice("code=".length), context);
    },
  };
}

test("serialized EA changes keep IDs and share a single save and cleanup", async () => {
  const item = { id: "a", type: "ellipse", groupIds: [] };
  const host = fixture(item);
  assert.equal(await host.run({ id: "a", shape: "diamond" }), "a");
  assert.equal(item.type, "diamond");
  assert.deepEqual(host.events, ["copy", "apply", "force", "destroy"]);
});

test("serialized EA note handles Unicode anchors without Node bindings", async () => {
  for (const [kind, value, suffix] of [
    ["heading", "Раздел", "#Раздел"],
    ["block", "block", "#^block"],
  ]) {
    const item = { id: "label" };
    const host = fixture(item);
    await host.run({
      note: "Тема.md",
      anchor: { kind, value },
      x: 0,
      y: 0,
      width: 300,
      height: 180,
    });
    assert.equal(item.link, "[[Тема" + suffix + "]]");
    assert.deepEqual(host.events, ["apply", "force", "destroy"]);
  }
});

test("route extents, stale revisions and failed saves", async () => {
  const item = {
    id: "edge",
    type: "line",
    points: [
      [0, 0],
      [1, 1],
    ],
  };
  const change = {
    id: "edge",
    points: [
      [0, 0],
      [-8, 10],
      [100, -10],
    ],
    curved: true,
  };
  const host = fixture(item);
  await host.run(change);
  assert.equal(item.width, 108);
  assert.equal(item.height, 20);
  const stale = fixture(item, { revision: "old" });
  await assert.rejects(stale.run(change), /STALE_REVISION/);
  assert.deepEqual(stale.events, []);
  const failed = fixture(item, { fail: true });
  await assert.rejects(failed.run(change), /SAVE_UNKNOWN/);
  assert.deepEqual(failed.events, ["copy", "apply", "destroy"]);
});

test("plain save resets the per-view flag and rejects a different revision", async () => {
  const host = fixture({});
  assert.equal(await host.save(), "saved");
  assert.equal(host.view.excalidrawData.disableCompression, false);
  assert.deepEqual(host.events, ["dirty", "plain"]);
  await assert.rejects(
    fixture({}, { revision: "old" }).save(),
    /PLAIN_VIEW_CHANGED/,
  );
});
