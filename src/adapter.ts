import { mkdir, writeFile, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { editCommand } from "./ea.js";
import { id } from "./graph.js";
import { digest, relative, safePath } from "./guard.js";
import { native } from "./native.js";
import { scene, type Element } from "./scene.js";

const coordinate = z.number().min(-100000).max(100000);
export const route = z.strictObject({
  id,
  points: z
    .array(z.array(coordinate).length(2))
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
export type ShapeChange = z.infer<typeof shapeChange>;
export type RouteChange = z.infer<typeof route>;
export type NoteChange = z.infer<typeof note>;
export type Change = ShapeChange | RouteChange | NoteChange;

export type Target = {
  path: string;
  view?: string;
  expectedRevision: string;
  requestId: string;
  change: Change;
};
const receiptDirectory = () =>
  join(homedir(), ".obsidian-excalidraw-mcp", "adapter");
const VERIFICATION_ATTEMPTS = 10;
const VERIFICATION_DELAY_MS = 700;

function receiptPath(requestId: string) {
  return join(
    receiptDirectory(),
    digest([process.env.OBSIDIAN_VAULT_PATH, requestId]),
  );
}

function matchesChange(item: Element | undefined, change: Change) {
  if (!item) return false;
  if ("note" in change) {
    const { anchor } = change;
    const suffix = anchor
      ? (anchor.kind === "block" ? "#^" : "#") + anchor.value
      : "";
    return (
      item.type === "embeddable" &&
      item.link === "[[" + change.note.slice(0, -3) + suffix + "]]"
    );
  }
  if (item.id !== change.id) return false;
  if ("shape" in change) return item.type === change.shape;
  if ("detachFromFrame" in change) return item.frameId === null;
  return (
    digest(item.points) === digest(change.points) &&
    Boolean(item.roundness) === change.curved
  );
}

async function claimRequest(file: string, input: Target) {
  const key = digest(input);
  await mkdir(receiptDirectory(), { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, key, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if ((await readFile(file, "utf8")) !== key)
      throw new Error("REQUEST_ID_CONFLICT");
    return false;
  }
}

export async function adapt(input: Target) {
  if ("note" in input.change)
    await safePath(process.env.OBSIDIAN_VAULT_PATH!, input.change.note);
  const file = receiptPath(input.requestId);
  if (!(await claimRequest(file, input)))
    return adapterReceipt(input.requestId);
  const { result } = await native("adapter", {
    path: input.path,
    code: editCommand(input),
  });
  const actual = id.parse(result.data);

  for (let attempt = 0; attempt < VERIFICATION_ATTEMPTS; attempt++) {
    const disk = await scene(input.path, "disk");
    const item = disk.elements.find((e) => e.id === actual);
    if (!matchesChange(item, input.change)) {
      await new Promise((resolve) =>
        setTimeout(resolve, VERIFICATION_DELAY_MS),
      );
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
  throw new Error("SAVE_UNCONFIRMED");
}

export async function adapterReceipt(requestId: string) {
  const file = receiptPath(requestId);
  try {
    return JSON.parse(await readFile(file + ".saved", "utf8")) as unknown;
  } catch {
    throw new Error(
      "UNKNOWN_OUTCOME: inspect live and disk before any further edit",
    );
  }
}
