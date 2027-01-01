import { z } from "zod";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  stat,
  mkdir,
  readFile,
  writeFile,
  rename,
  unlink,
  copyFile,
  constants,
} from "node:fs/promises";
import { graph, id, plan } from "./graph.js";
import { safePath, digest } from "./guard.js";
import { native } from "./native.js";
import { scene, type Element } from "./scene.js";

export const managed = graph.extend({
  edges: z.array(z.strictObject({ id, from: id, to: id })).max(320),
});
type Graph = z.infer<typeof managed>;
const state = z.object({
  graph: managed,
  map: z.record(id, id),
  labels: z.record(id, id),
});
type State = z.infer<typeof state>;
const pending = z.object({
  requestId: z.string(),
  desired: managed,
  old: state.optional(),
  remove: z.array(id),
  command: z.enum(["create", "apply"]),
});
type Journal = z.infer<typeof pending>;
async function load(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}
function verify(s: State, items: Element[]) {
  const byId = new Map(items.map((e) => [e.id, e]));
  const keys = [...Object.values(s.map), ...Object.values(s.labels)];
  if (
    new Set(keys).size !== keys.length ||
    keys.length !== s.graph.nodes.length * 2 + s.graph.edges.length
  )
    throw Error("MAP_DRIFT");
  for (const n of s.graph.nodes) {
    const box = byId.get(s.map[n.id]!);
    const label = byId.get(s.labels[n.id]!);
    if (
      !box ||
      box.type !== "rectangle" ||
      !label ||
      label.type !== "text" ||
      label.containerId !== box.id ||
      !box.boundElements?.some((e) => e.id === label.id)
    )
      throw Error("MAP_DRIFT " + n.id);
  }
  for (const e of s.graph.edges) {
    const arrow = byId.get(s.map[e.id]!);
    if (
      !arrow ||
      arrow.type !== "arrow" ||
      arrow.startBinding?.elementId !== s.map[e.from] ||
      arrow.endBinding?.elementId !== s.map[e.to]
    )
      throw Error("EDGE_DRIFT " + e.id);
  }
}
export async function diff(old: State, items: Element[], desired: Graph) {
  verify(old, items);
  const operations: Record<string, unknown>[] = [];
  const remove: string[] = [];
  const byId = new Map(items.map((e) => [e.id, e]));
  const boxes = await plan(desired);
  const right = Math.max(...items.map((e) => e.x + e.width)) + 100;

  for (const e of old.graph.edges) {
    const next = desired.edges.find((m) => m.id === e.id);
    if (!next || e.from !== next.from || e.to !== next.to) {
      const arrow = byId.get(old.map[e.id]!)!;
      if (
        arrow.locked ||
        arrow.groupIds.length ||
        arrow.frameId ||
        arrow.boundElements?.length
      )
        throw Error("EDGE_DEPENDENCY");
      remove.push(arrow.id);
    }
  }
  for (const n of old.graph.nodes) {
    if (desired.nodes.some((m) => m.id === n.id)) continue;
    const box = byId.get(old.map[n.id]!)!;
    const label = byId.get(old.labels[n.id]!)!;
    if (
      (label.originalText ?? label.text) !== n.label ||
      (box.link ?? null) !== (n.link ?? null)
    )
      throw Error("FIELD_CONFLICT " + n.id + ".delete");
    if (
      [box, label].some((e) => e.locked || e.frameId || e.groupIds.length) ||
      label.boundElements?.length ||
      box.boundElements?.some(
        (e) => e.id !== label.id && !remove.includes(e.id),
      )
    )
      throw Error("NODE_DEPENDENCY " + n.id);
    remove.push(label.id, box.id);
  }
  if (remove.length) {
    const removed = new Set(remove);
    for (const item of items) {
      if (removed.has(item.id)) continue;
      if (
        [
          item.startBinding?.elementId,
          item.endBinding?.elementId,
          item.containerId,
          item.frameId,
        ].some((key) => key && removed.has(key))
      )
        throw Error("UNMANAGED_DEPENDENCY " + item.id);
    }
    if (remove.length >= items.length) throw Error("SCENE_CLEAR");
    operations.push({ op: "delete", ids: remove });
  }
  for (const [i, n] of desired.nodes.entries()) {
    const before = old.graph.nodes.find((m) => m.id === n.id);
    if (!before) {
      if (old.map[n.id] || byId.has(n.id)) throw Error("KEY_COLLISION");
      const box = boxes[i]!;
      operations.push({ op: "add", elements: [{ ...box, x: right + box.x! }] });
      continue;
    }
    const label = byId.get(old.labels[n.id]!)!;
    const box = byId.get(old.map[n.id]!)!;
    for (const [field, prev, current, next, target] of [
      [
        "text",
        before.label,
        label.originalText ?? label.text,
        n.label,
        label.id,
      ],
      ["link", before.link ?? null, box.link ?? null, n.link ?? null, box.id],
    ] as const) {
      if (prev === next || current === next) continue;
      if (current !== prev) throw Error("FIELD_CONFLICT " + n.id + "." + field);
      operations.push({ op: "update", id: target, set: { [field]: next } });
    }
    if (before.width !== n.width || before.height !== n.height)
      throw Error("RESIZE_WITH_APPLY_EDITS");
  }
  for (const e of desired.edges) {
    if (
      old.graph.edges.some(
        (m) => m.id === e.id && m.from === e.from && m.to === e.to,
      )
    )
      continue;
    if (byId.has(e.id) || old.graph.nodes.some((n) => n.id === e.id))
      throw Error("KEY_COLLISION");
    operations.push({
      op: "connect",
      id: e.id,
      from: old.map[e.from] ?? e.from,
      to: old.map[e.to] ?? e.to,
    });
  }
  if (operations.length > 100) throw Error("OPERATION_LIMIT");
  return { operations, remove };
}
async function finalize(
  file: string,
  path: string,
  j: Journal,
  result: Awaited<ReturnType<typeof native>>["result"],
) {
  if (
    result.requestId !== j.requestId ||
    result.command !== j.command ||
    result.status !== "completed" ||
    result.ok !== true ||
    result.persistence !== "saved" ||
    result.mutation !== "applied"
  )
    throw Error("RECEIPT_REQUIRED " + j.requestId);
  z.object({ path: z.literal(path) }).parse(result.target);
  const ids = z
    .object({ idMap: z.record(z.string(), z.string()) })
    .parse(result.data).idMap;
  const { elements } = await scene(path, "disk");
  if (elements.some((e) => j.remove.includes(e.id)))
    throw Error("DELETE_NOT_SAVED");
  const next: State = { graph: j.desired, map: {}, labels: {} };
  for (const n of [...j.desired.nodes, ...j.desired.edges]) {
    const existing = j.old?.map[n.id];
    const retained = existing && !j.remove.includes(existing);
    const actual = id.parse(
      retained ? existing : Object.hasOwn(ids, n.id) ? ids[n.id] : undefined,
    );
    next.map[n.id] = actual;
    if ("label" in n) {
      const label = elements.find(
        (e) => e.containerId === actual && e.type === "text",
      );
      if (!label) throw Error("LABEL_MISSING");
      const before = j.old?.graph.nodes.find((m) => m.id === n.id);
      if (
        before?.label !== n.label &&
        (label.originalText ?? label.text) !== n.label
      )
        throw Error("LABEL_NOT_SAVED");
      if (
        (!before || before.link !== n.link) &&
        (elements.find((e) => e.id === actual)?.link ?? null) !==
          (n.link ?? null)
      )
        throw Error("LINK_NOT_SAVED");
      next.labels[n.id] = label.id;
    }
  }
  verify(next, elements);
  const temp = file + "." + randomUUID();
  await writeFile(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
  await rename(temp, file);
  await unlink(file + ".pending");
  return { result, idMap: next.map, labels: next.labels };
}
export async function sync(a: {
  path: string;
  view?: string;
  desired: Graph;
  confirm?: string;
  requestId?: string;
  allowDelete: string[];
  recover?: boolean;
}) {
  const { path, desired, view, requestId } = a;
  const root = resolve(process.env.OBSIDIAN_VAULT_PATH!);
  const dir = join(homedir(), ".obsidian-excalidraw-mcp", digest(root));
  const file = join(dir, digest(path) + ".json");
  const journal = pending.optional().parse(await load(file + ".pending"));
  if (journal) {
    if (
      !a.recover ||
      requestId !== journal.requestId ||
      digest(desired) !== digest(journal.desired)
    )
      throw Error("PENDING " + journal.requestId);
    const receipt = await native("result", { requestId });
    return finalize(file, path, journal, receipt.result);
  }
  if (a.recover) throw Error("NO_PENDING_OPERATION");
  const old = state.optional().parse(await load(file));

  const input = await safePath(root, path);
  const layout = await plan(desired);
  if (!old)
    await stat(input).then(
      () => {
        throw Error("UNMANAGED_PATH");
      },
      (e) => {
        if (e.code !== "ENOENT") throw e;
      },
    );
  const current = old ? await scene(path, "live", view) : undefined;
  const { operations, remove } =
    old && current
      ? await diff(old, current.elements, desired)
      : { operations: [{ op: "create", elements: layout }], remove: [] };
  const revision = current?.revision;
  const confirm = digest([file, view, old, desired, revision, operations]);
  if (!a.confirm || !operations.length)
    return {
      revision,
      operations,
      remove,
      confirm,
      idMap: old?.map,
      labels: old?.labels,
    };
  if (
    !requestId ||
    confirm !== a.confirm ||
    digest([...a.allowDelete].sort()) !== digest([...remove].sort())
  )
    throw Error("PLAN_MISMATCH");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const command = old ? "apply" : "create";
  const j: Journal = { requestId, desired, old, remove, command };
  if (old)
    await copyFile(
      input,
      file + "." + randomUUID() + ".bak",
      constants.COPYFILE_EXCL,
    );
  await writeFile(file + ".pending", JSON.stringify(j), {
    flag: "wx",
    mode: 0o600,
  });
  const { result, failed } = await native(
    command,
    old
      ? { path, view, requestId, expectedRevision: revision, operations }
      : { path, requestId, elements: layout },
  );
  if (failed) {
    if (result.ok === false && result.mutation === "not-applied")
      await unlink(file + ".pending");
    throw Error(
      JSON.stringify(result.error ?? result.appearanceError ?? "PENDING"),
    );
  }
  return finalize(file, path, j, result);
}
