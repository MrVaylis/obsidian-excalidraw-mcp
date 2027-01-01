import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// В каждом сценарии разрешена только активная тестовая вкладка.
function inTestView(path, action) {
  const encoded = Buffer.from(path).toString("base64");
  const code = `
 const path = new TextDecoder().decode(Uint8Array.from(atob("${encoded}"), c=>c.charCodeAt(0)));
 const leaf=app.workspace.activeLeaf;
 const view=leaf.view;
 if(view.file?.path!==path)throw new Error("wrong view");
 return await (${action.toString()})(view,leaf);
 `;
  return execFileSync(
    process.env.OBSIDIAN_BIN,
    ["vault=" + process.env.OBSIDIAN_VAULT_ID, "eval", "code=" + code],
    { windowsHide: true, encoding: "utf8" },
  );
}

export function selectFirst(path) {
  inTestView(path, (view) => {
    const api = view.excalidrawAPI;
    api.updateScene({
      appState: {
        selectedElementIds: { [api.getSceneElements()[0].id]: true },
      },
    });
  });
}

export function closeTestTab(path) {
  const output = inTestView(path, (view, leaf) => {
    if (
      view.isSaveInProgress() ||
      view.semaphores.dirty ||
      view.semaphores.isEditingText
    )
      throw new Error("busy");
    leaf.detach();
    return "closed";
  });
  assert.match(output, /=> closed/);
}

export function savePlain(path) {
  const output = inTestView(path, async (view) => {
    if (view.isSaveInProgress() || view.semaphores.isEditingText)
      throw new Error("wrong or busy view");
    view.excalidrawData.disableCompression = true;
    view.setDirty();
    await view.save(true, true, true);
    return "verified";
  });
  assert.match(output, /=> verified/);
}

export function saveAgain(path) {
  const output = inTestView(path, async (view) => {
    if (view.isSaveInProgress() || view.semaphores.isEditingText)
      throw new Error("wrong or busy view");
    view.setDirty();
    await view.forceSave();
    return "verified";
  });
  assert.match(output, /=> verified/);
}
