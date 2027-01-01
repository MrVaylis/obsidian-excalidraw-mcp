import type { Drawing } from "./obsidian.js";
import type {
  Change,
  Target,
  ShapeChange,
  RouteChange,
  NoteChange,
} from "./adapter.js";

// В приложение передаётся только эта функция и закодированные данные.
async function execute(encoded: string) {
  const input = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    ),
  ) as Target;
  const { change, path, view, expectedRevision } = input;
  const leaf = app.workspace.activeLeaf;
  const host = ExcalidrawAutomate;
  const live = await host.executeCLI({
    apiVersion: 1,
    command: "read",
    source: "live",
    detail: "summary",
    path,
    ...(view ? { view } : {}),
  });
  if (
    !live.ok ||
    live.data.revision !== expectedRevision ||
    leaf !== app.workspace.activeLeaf ||
    leaf.view.file.path !== path ||
    leaf.id !== expectedRevision.split(":")[1]
  )
    throw new Error("STALE_REVISION");
  const ea = new host.constructor(host.plugin, leaf.view);

  // Все вспомогательные функции остаются внутри execute, чтобы код не зависел от Node.js.
  function addNote(change: NoteChange) {
    const file = app.vault.getFileByPath(change.note);
    if (!file) throw new Error("NOTE_NOT_FOUND");
    const anchor = change.anchor;
    const cache = app.metadataCache.getFileCache(file);
    if (
      anchor?.kind === "heading" &&
      cache?.headings?.filter((h) => h.heading === anchor.value).length !== 1
    )
      throw new Error("HEADING_MISSING_OR_AMBIGUOUS");
    if (
      anchor?.kind === "block" &&
      !Object.hasOwn(cache?.blocks ?? {}, anchor.value)
    )
      throw new Error("BLOCK_MISSING");
    const suffix = anchor
      ? (anchor.kind === "block" ? "#^" : "#") + anchor.value
      : "";
    const key = ea.addEmbeddable(
      change.x,
      change.y,
      change.width,
      change.height,
      undefined,
      file,
    );
    const note = ea.getElement(key);
    note.link = "[[" + change.note.slice(0, -3) + suffix + "]]";

    return key;
  }

  function editShape(item: Drawing | undefined, change: ShapeChange) {
    if (
      !item ||
      item.locked ||
      item.type === "frame" ||
      item.groupIds.length ||
      item.containerId ||
      item.boundElements?.length
    )
      throw new Error("SHAPE_DEPENDENCY");
    ea.copyViewElementsToEAforEditing([item]);
    const copy = ea.getElement(item.id);
    if ("shape" in change) {
      if (!["rectangle", "diamond", "ellipse"].includes(item.type))
        throw new Error("INCOMPATIBLE_TYPE");
      copy.type = change.shape;
      copy.roundness = null;
    } else {
      if (item.frameId !== change.detachFromFrame)
        throw new Error("FRAME_MISMATCH");
      copy.frameId = null;
    }

    return copy.id;
  }

  function reshape(item: Drawing | undefined, change: RouteChange) {
    if (
      !item ||
      !["arrow", "line"].includes(item.type) ||
      item.elbowed ||
      item.locked ||
      item.angle ||
      item.boundElements?.length
    )
      throw new Error("UNSUPPORTED_ROUTE");
    const last = change.points.at(-1)!;
    const end = item.points.at(-1)!;
    if (item.endBinding && (last[0] !== end[0] || last[1] !== end[1]))
      throw new Error("BOUND_ENDPOINT");
    ea.copyViewElementsToEAforEditing([item]);
    const line = ea.getElement(item.id);
    line.points = change.points;
    line.roundness = change.curved ? { type: 2 } : null;
    const span = (i: 0 | 1) =>
      Math.max(...change.points.map((p) => p[i]!)) -
      Math.min(...change.points.map((p) => p[i]!));
    line.width = span(0);
    line.height = span(1);

    return line.id;
  }

  function prepare(change: Change) {
    if ("note" in change) return addNote(change);
    const item = ea
      .getViewElements()
      .find((element) => element.id === change.id);
    if ("points" in change) return reshape(item, change);
    return editShape(item, change);
  }

  try {
    const actualId = prepare(change);
    if (!(await ea.addElementsToView(false, true, false, false)))
      throw new Error("SAVE_UNKNOWN");
    if (leaf.view.file.path === path) await leaf.view.forceSave();
    return actualId;
  } finally {
    ea.destroy();
  }
}

export function editCommand(input: Target) {
  const encoded = Buffer.from(JSON.stringify(input)).toString("base64");
  const source = execute.toString().replace(/^[ \t]+/gm, "");
  return "(" + source + ")('" + encoded + "')";
}
