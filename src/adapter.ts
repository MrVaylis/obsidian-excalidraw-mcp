import { z } from "zod";
import { id } from "./graph.js";
import { native } from "./native.js";
import { scene } from "./scene.js";
import { digest, relative, safePath } from "./guard.js";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";

const coordinate = z.number().min(-100000).max(100000);
export const route = z.strictObject({
  id,
  points: z
    .array(z.tuple([coordinate, coordinate]))
    .min(2)
    .max(128)
    .refine(
      (p) =>
        p[0]?.[0] === 0 &&
        p[0]?.[1] === 0 &&
        p.some(([x, y]) => x !== 0 || y !== 0),
    ),
  curved: z.boolean(),
});
export const note = z.strictObject({
  anchor: z
    .discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("heading"),
        value: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .regex(/^[^#|\[\]\r\n]+$/),
      }),
      z.strictObject({
        kind: z.literal("block"),
        value: z.string().regex(/^[a-zA-Z0-9-]{1,128}$/),
      }),
    ])
    .optional(),
  note: relative.refine(
    (p) =>
      p.endsWith(".md") && !p.endsWith(".excalidraw.md") && !/[#|\[\]]/.test(p),
  ),
  x: coordinate,
  y: coordinate,
  width: z.number().min(80).max(4096),
  height: z.number().min(80).max(4096),
});
export const shapeChange = z.union([
  z.strictObject({ id, shape: z.enum(["rectangle", "diamond", "ellipse"]) }),
  z.strictObject({ id, detachFromFrame: id }),
]);
type Change =
  z.infer<typeof shapeChange> | z.infer<typeof route> | z.infer<typeof note>;
type Target = {
  path: string;
  view?: string;
  expectedRevision: string;
  requestId: string;
  change: Change;
};
type Drawing = {
  id: string;
  type: string;
  link: string;
  frameId: string | null;
  groupIds: string[];
  containerId?: string;
  points: number[][];
  elbowed?: boolean;
  angle: number;
  startBinding?: unknown;
  endBinding?: unknown;
  boundElements?: unknown[];
  locked: boolean;
  width: number;
  height: number;
  roundness: { type: number } | null;
};
interface Automation {
  constructor: new (plugin: unknown, view: unknown) => Automation;
  plugin: unknown;
  executeCLI(
    args: object,
  ): Promise<{ ok: boolean; data: { revision: string; viewId?: string } }>;
  addEmbeddable(
    x: number,
    y: number,
    width: number,
    height: number,
    url: undefined,
    file: object,
  ): string;
  getViewElements(): Drawing[];
  copyViewElementsToEAforEditing(items: Drawing[]): void;
  getElement(id: string): Drawing;
  addElementsToView(
    move: boolean,
    save: boolean,
    top: boolean,
    restore: boolean,
  ): Promise<boolean>;
  destroy(): void;
}
declare const ExcalidrawAutomate: Automation;
declare const app: {
  metadataCache: {
    getFileCache(file: object): {
      headings?: { heading: string }[];
      blocks?: Record<string, unknown>;
    } | null;
  };
  vault: { getFileByPath(path: string): object | null };
  workspace: {
    activeLeaf: {
      id: string;
      view: { file: { path: string }; forceSave(): Promise<void> };
    };
  };
};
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
    throw Error("STALE_REVISION");
  const ea = new host.constructor(host.plugin, leaf.view);
  try {
    if ("note" in change) {
      const file = app.vault.getFileByPath(change.note);
      if (!file) throw Error("NOTE_NOT_FOUND");
      const anchor = change.anchor;
      const cache = app.metadataCache.getFileCache(file);
      if (
        anchor?.kind === "heading" &&
        cache?.headings?.filter((h) => h.heading === anchor.value).length !== 1
      )
        throw Error("HEADING_MISSING_OR_AMBIGUOUS");
      if (
        anchor?.kind === "block" &&
        !Object.hasOwn(cache?.blocks ?? {}, anchor.value)
      )
        throw Error("BLOCK_MISSING");
      const suffix = anchor
        ? "#" + (anchor.kind === "block" ? "^" : "") + anchor.value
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
      if (!(await ea.addElementsToView(false, true, false, false)))
        throw Error("SAVE_UNKNOWN");
      if (leaf.view.file.path === path) await leaf.view.forceSave();
      return key;
    }
    const item = ea.getViewElements().find((e) => e.id === change.id);
    if ("shape" in change || "detachFromFrame" in change) {
      if (
        !item ||
        item.locked ||
        item.type === "frame" ||
        item.groupIds.length ||
        item.containerId ||
        item.boundElements?.length
      )
        throw Error("SHAPE_DEPENDENCY");
      ea.copyViewElementsToEAforEditing([item]);
      const copy = ea.getElement(item.id);
      if ("shape" in change) {
        if (!["rectangle", "diamond", "ellipse"].includes(item.type))
          throw Error("INCOMPATIBLE_TYPE");
        copy.type = change.shape;
        copy.roundness = null;
      } else {
        if (item.frameId !== change.detachFromFrame)
          throw Error("FRAME_MISMATCH");
        copy.frameId = null;
      }
      if (!(await ea.addElementsToView(false, true, false, false)))
        throw Error("SAVE_UNKNOWN");
      if (leaf.view.file.path === path) await leaf.view.forceSave();
      return copy.id;
    }
    if (
      !item ||
      !["arrow", "line"].includes(item.type) ||
      item.elbowed ||
      item.locked ||
      item.angle ||
      item.boundElements?.length
    )
      throw Error("UNSUPPORTED_ROUTE");
    const last = change.points.at(-1)!;
    const end = item.points.at(-1)!;
    if (item.endBinding && (last[0] !== end[0] || last[1] !== end[1]))
      throw Error("BOUND_ENDPOINT");
    ea.copyViewElementsToEAforEditing([item]);
    const e = ea.getElement(item.id);
    e.points = change.points;
    e.roundness = change.curved ? { type: 2 } : null;
    const span = (i: 0 | 1) =>
      Math.max(...change.points.map((p) => p[i])) -
      Math.min(...change.points.map((p) => p[i]));
    e.width = span(0);
    e.height = span(1);
    if (!(await ea.addElementsToView(false, true, false, false)))
      throw Error("SAVE_UNKNOWN");
    if (leaf.view.file.path === path) await leaf.view.forceSave();
    return e.id;
  } finally {
    ea.destroy();
  }
}
export async function adapt(input: Target) {
  if ("note" in input.change)
    await safePath(process.env.OBSIDIAN_VAULT_PATH!, input.change.note);
  const encoded = Buffer.from(JSON.stringify(input)).toString("base64");
  const token = digest([process.env.OBSIDIAN_VAULT_PATH, input.requestId]);
  const dir = join(homedir(), ".obsidian-excalidraw-mcp", "adapter");
  const file = join(dir, token);
  const key = digest(input);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, key, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    if ((await readFile(file, "utf8")) !== key)
      throw Error("REQUEST_ID_CONFLICT");
    return adapterReceipt(input.requestId);
  }
  const { result } = await native("adapter", {
    path: input.path,
    code:
      "(" +
      execute.toString().replace(/^[ \t]+/gm, "") +
      ")('" +
      encoded +
      "')",
  });
  const actual = id.parse(result.data);
  const anchor = "note" in input.change ? input.change.anchor : undefined;
  const suffix = anchor
    ? "#" + (anchor.kind === "block" ? "^" : "") + anchor.value
    : "";
  for (let attempt = 0; attempt < 10; attempt++) {
    const disk = await scene(input.path, "disk");
    const item = disk.elements.find((e) => e.id === actual);
    const change = input.change;
    let verified = false;
    if (item) {
      if ("note" in change)
        verified =
          item.type === "embeddable" &&
          item.link === "[[" + change.note.slice(0, -3) + suffix + "]]";
      else if (actual === change.id) {
        if ("shape" in change) verified = item.type === change.shape;
        else if ("detachFromFrame" in change) verified = item.frameId === null;
        else
          verified =
            digest(item.points) === digest(change.points) &&
            !!item.roundness === change.curved;
      }
    }
    if (!verified) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      continue;
    }
    const saved = {
      command: "adapter",
      requestId: input.requestId,
      ok: true,
      mutation: "applied",
      persistence: "saved",
      status: "completed",
      data: { id: actual, revision: disk.revision },
    };
    await writeFile(file + ".saved", JSON.stringify(saved), {
      flag: "wx",
      mode: 0o600,
    });
    return saved;
  }
  throw Error("SAVE_UNCONFIRMED");
}
export async function adapterReceipt(requestId: string) {
  const file = join(
    homedir(),
    ".obsidian-excalidraw-mcp",
    "adapter",
    digest([process.env.OBSIDIAN_VAULT_PATH, requestId]),
  );
  try {
    return JSON.parse(await readFile(file + ".saved", "utf8")) as unknown;
  } catch {
    throw Error(
      "UNKNOWN_OUTCOME: inspect live and disk before any further edit",
    );
  }
}
