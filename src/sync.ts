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
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { z } from "zod";

import { id, plan } from "./graph.js";
import { safePath, digest } from "./guard.js";
import { native } from "./native.js";
import {
  diff,
  verify,
  managed,
  state,
  type Graph,
  type State,
} from "./reconcile.js";
import { scene, type Element } from "./scene.js";

export { diff, managed };

const pending = z.object({
  requestId: z.string(),
  desired: managed,
  old: state.optional(),
  remove: z.array(id),
  command: z.enum(["create", "apply"]),
});
type Journal = z.infer<typeof pending>;

async function assertNewPath(path: string) {
  try {
    await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new Error("UNMANAGED_PATH");
}

async function load(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw e;
  }
}

function verifiedMap(
  journal: Journal,
  ids: Record<string, string>,
  elements: Element[],
) {
  const next: State = { graph: journal.desired, map: {}, labels: {} };
  for (const entry of [...journal.desired.nodes, ...journal.desired.edges]) {
    const existing = journal.old?.map[entry.id];
    const retained = existing && !journal.remove.includes(existing);
    const created = Object.hasOwn(ids, entry.id) ? ids[entry.id] : undefined;
    const actual = id.parse(retained ? existing : created);
    next.map[entry.id] = actual;
    if ("label" in entry) {
      const label = elements.find(
        (e) => e.containerId === actual && e.type === "text",
      );
      if (!label) throw new Error("LABEL_MISSING");
      const before = journal.old?.graph.nodes.find((m) => m.id === entry.id);
      if (
        before?.label !== entry.label &&
        (label.originalText ?? label.text) !== entry.label
      )
        throw new Error("LABEL_NOT_SAVED");
      if (
        (!before || before.link !== entry.link) &&
        (elements.find((e) => e.id === actual)?.link ?? null) !==
          (entry.link ?? null)
      )
        throw new Error("LINK_NOT_SAVED");
      next.labels[entry.id] = label.id;
    }
  }
  verify(next, elements);

  return next;
}

async function finalize(
  file: string,
  path: string,
  journal: Journal,
  result: Awaited<ReturnType<typeof native>>["result"],
) {
  if (
    result.requestId !== journal.requestId ||
    result.command !== journal.command ||
    result.status !== "completed" ||
    result.ok !== true ||
    result.persistence !== "saved" ||
    result.mutation !== "applied"
  )
    throw new Error("RECEIPT_REQUIRED " + journal.requestId);
  z.object({ path: z.literal(path) }).parse(result.target);
  const ids = z
    .object({ idMap: z.record(z.string(), z.string()) })
    .parse(result.data).idMap;
  const { elements } = await scene(path, "disk");
  if (elements.some((e) => journal.remove.includes(e.id)))
    throw new Error("DELETE_NOT_SAVED");
  const next = verifiedMap(journal, ids, elements);

  // Публикуем карту только после сверки квитанции и фактического состояния на диске.
  const temp = file + "." + randomUUID();
  await writeFile(temp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
  await rename(temp, file);
  await unlink(file + ".pending");
  return { result, idMap: next.map, labels: next.labels };
}

type SyncRequest = {
  path: string;
  view?: string;
  desired: Graph;
  confirm?: string;
  requestId?: string;
  allowDelete: string[];
  recover?: boolean;
};

export async function sync(request: SyncRequest) {
  const { path, desired, view, requestId } = request;
  const root = resolve(process.env.OBSIDIAN_VAULT_PATH!);
  const dir = join(homedir(), ".obsidian-excalidraw-mcp", digest(root));
  const file = join(dir, digest(path) + ".json");
  const interrupted = pending.optional().parse(await load(file + ".pending"));
  if (interrupted) {
    if (
      !request.recover ||
      requestId !== interrupted.requestId ||
      digest(desired) !== digest(interrupted.desired)
    )
      throw new Error("PENDING " + interrupted.requestId);
    const receipt = await native("result", { requestId });
    return finalize(file, path, interrupted, receipt.result);
  }
  if (request.recover) throw new Error("NO_PENDING_OPERATION");
  const old = state.optional().parse(await load(file));

  const input = await safePath(root, path);
  const layout = await plan(desired);
  if (!old) await assertNewPath(input);

  const current = old ? await scene(path, "live", view) : undefined;
  const { operations, remove } =
    old && current
      ? await diff(old, current.elements, desired, layout)
      : { operations: [{ op: "create", elements: layout }], remove: [] };
  const revision = current?.revision;
  const confirm = digest([file, view, old, desired, revision, operations]);
  if (!request.confirm || !operations.length)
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
    confirm !== request.confirm ||
    digest([...request.allowDelete].sort()) !== digest([...remove].sort())
  )
    throw new Error("PLAN_MISMATCH");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const command = old ? "apply" : "create";
  const journal: Journal = { requestId, desired, old, remove, command };
  if (old)
    await copyFile(
      input,
      file + "." + randomUUID() + ".bak",
      constants.COPYFILE_EXCL,
    );
  await writeFile(file + ".pending", JSON.stringify(journal), {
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
    throw new Error(
      JSON.stringify(result.error ?? result.appearanceError ?? "PENDING"),
    );
  }
  return finalize(file, path, journal, result);
}
