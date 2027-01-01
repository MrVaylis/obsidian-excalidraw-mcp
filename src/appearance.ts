import { z } from "zod";

import { plainDrawing } from "./format.js";
import { safePath } from "./guard.js";
import type { native as dispatch } from "./native.js";

async function setAppearance(encoded: string) {
  const { path, viewId, theme, preservePlain } = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    ),
  );
  const leaf = app.workspace
    .getLeavesOfType("excalidraw")
    .find((l) => l.id === viewId);
  if (!leaf || leaf.view.file.path !== path) throw new Error("VIEW_MISMATCH");
  await app.workspace.revealLeaf(leaf);
  app.workspace.setActiveLeaf(leaf, { focus: true });
  const v = leaf.view;
  if (!v || v.file.path !== path) throw new Error("VIEW_MISMATCH");
  // При открытии несжатой сцены плагин может сам запланировать сохранение.
  if (preservePlain) v.excalidrawData.disableCompression = true;
  const api = v.excalidrawAPI;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (v.file.path !== path) throw new Error("VIEW_MISMATCH");
    const s = api.getAppState();
    if (theme) v.setTheme(theme);
    const delta = 0.5 * (1 - 1 / s.zoom.value);
    api.updateScene({
      appState: {
        zoom: { value: 1 },
        scrollX: s.scrollX + s.width * delta,
        scrollY: s.scrollY + s.height * delta,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (api.getAppState().zoom.value === 1) break;
  }
  if (api.getAppState().zoom.value !== 1) throw new Error("VIEW_NOT_UPDATED");
  if (theme) {
    if (v.file.path !== path) throw new Error("VIEW_MISMATCH");
    v.setDirty();
    await v.forceSave();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const disk = (await ExcalidrawAutomate.getSceneFromFile(v.file)).appState;
    if (disk.theme !== theme || disk.zoom?.value !== 1)
      throw new Error("APPEARANCE_NOT_SAVED");
  }
  if (
    api.getAppState().zoom.value !== 1 ||
    (theme && api.getAppState().theme !== theme)
  )
    throw new Error("VIEW_NOT_UPDATED");
  return "verified";
}

export async function open(
  native: typeof dispatch,
  path: string,
  view?: string,
  theme?: "light" | "dark",
) {
  const preservePlain = await plainDrawing(
    await safePath(process.env.OBSIDIAN_VAULT_PATH!, path),
  );
  const opened = await native("open", { path, view });
  if (opened.failed) return opened;
  const { viewId } = z.object({ viewId: z.string() }).parse(opened.result.data);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const payload = Buffer.from(
    JSON.stringify({ path, viewId, theme, preservePlain }),
  ).toString("base64");
  const checked = await native("adapter", {
    path,
    code: "(" + setAppearance.toString() + ")('" + payload + "')",
  });
  if (checked.result.data !== "verified")
    throw new Error("APPEARANCE_UNVERIFIED");
  return native("read", {
    path,
    view: viewId,
    source: "live",
    detail: "summary",
  });
}
