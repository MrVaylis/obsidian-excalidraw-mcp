import { readFile } from "node:fs/promises";
import { z } from "zod";

export function drawingFormat(markdown: string) {
  const marker =
    /^##? Drawing[ \t]*\r?\n(?:[ \t]*\r?\n)*\x60{3}(compressed-json|json)[ \t]*\r?$/gm;
  const matches = [...markdown.matchAll(marker)];
  if (matches.length !== 1) return undefined;
  return matches[0]?.[1];
}
export async function plainDrawing(path: string) {
  const text = await readFile(path, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return drawingFormat(text) === "json";
}

type Target = { path: string; viewId: string; revision: string };
type View = {
  file: { path: string };
  isSaveInProgress(): boolean;
  semaphores: { dirty: boolean; isEditingText: boolean };
  excalidrawData: { disableCompression: boolean };
  setDirty(): void;
  save(
    force: boolean,
    preventReload: boolean,
    override: boolean,
  ): Promise<void>;
};
declare const app: {
  workspace: { getLeavesOfType(type: string): { id: string; view: View }[] };
};
declare const ExcalidrawAutomate: {
  executeCLI(
    request: object,
  ): Promise<{ ok: boolean; data: { revision: string } }>;
};

// Сериализацию выполняет только плагин в той же вкладке и на подтверждённой ревизии.
async function savePlain(encoded: string) {
  const { path, viewId, revision } = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    ),
  ) as Target;
  const before = await ExcalidrawAutomate.executeCLI({
    apiVersion: 1,
    command: "read",
    detail: "summary",
    source: "live",
    path,
    view: viewId,
  });
  const leaf = app.workspace
    .getLeavesOfType("excalidraw")
    .find((l) => l.id === viewId);
  const v = leaf?.view;
  if (
    !before.ok ||
    before.data.revision !== revision ||
    v?.file.path !== path ||
    v.isSaveInProgress() ||
    v.semaphores.dirty ||
    v.semaphores.isEditingText
  )
    throw Error("PLAIN_VIEW_CHANGED");
  const data = v.excalidrawData;
  const previous = data.disableCompression;
  try {
    data.disableCompression = true;
    v.setDirty();
    await v.save(true, true, true);
  } finally {
    data.disableCompression = previous;
  }
  return "saved";
}

export function plainSaveCommand(path: string, result: unknown) {
  const { target, revision } = z
    .object({
      target: z.object({ path: z.literal(path), viewId: z.string().min(1) }),
      revision: z.string().min(1),
    })
    .parse(result);
  const encoded = Buffer.from(JSON.stringify({ ...target, revision })).toString(
    "base64",
  );
  return "code=(" + savePlain.toString() + ")('" + encoded + "')";
}
