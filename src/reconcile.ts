import { z } from "zod";

import { graph, id, plan } from "./graph.js";
import type { Element } from "./scene.js";

export const managed = graph.extend({
  edges: z.array(z.strictObject({ id, from: id, to: id })).max(320),
});
export type Graph = z.infer<typeof managed>;
export const state = z.object({
  graph: managed,
  map: z.record(id, id),
  labels: z.record(id, id),
});
export type State = z.infer<typeof state>;

export function verify(previous: State, items: Element[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const keys = [
    ...Object.values(previous.map),
    ...Object.values(previous.labels),
  ];
  if (
    new Set(keys).size !== keys.length ||
    keys.length !==
      previous.graph.nodes.length * 2 + previous.graph.edges.length
  )
    throw new Error("MAP_DRIFT");
  for (const node of previous.graph.nodes) {
    const box = byId.get(previous.map[node.id]!);
    const label = byId.get(previous.labels[node.id]!);
    if (
      !box ||
      box.type !== "rectangle" ||
      !label ||
      label.type !== "text" ||
      label.containerId !== box.id ||
      !box.boundElements?.some((binding) => binding.id === label.id)
    )
      throw new Error("MAP_DRIFT " + node.id);
  }
  for (const edge of previous.graph.edges) {
    const arrow = byId.get(previous.map[edge.id]!);
    if (
      !arrow ||
      arrow.type !== "arrow" ||
      arrow.startBinding?.elementId !== previous.map[edge.from] ||
      arrow.endBinding?.elementId !== previous.map[edge.to]
    )
      throw new Error("EDGE_DRIFT " + edge.id);
  }
}

function removals(
  old: State,
  items: Element[],
  desired: Graph,
  byId: Map<string, Element>,
) {
  const remove: string[] = [];
  for (const edge of old.graph.edges) {
    const next = desired.edges.find((m) => m.id === edge.id);
    if (!next || edge.from !== next.from || edge.to !== next.to) {
      const arrow = byId.get(old.map[edge.id]!)!;
      if (
        arrow.locked ||
        arrow.groupIds.length ||
        arrow.frameId ||
        arrow.boundElements?.length
      )
        throw new Error("EDGE_DEPENDENCY");
      remove.push(arrow.id);
    }
  }
  for (const node of old.graph.nodes) {
    if (desired.nodes.some((m) => m.id === node.id)) continue;
    const box = byId.get(old.map[node.id]!)!;
    const label = byId.get(old.labels[node.id]!)!;
    if (
      (label.originalText ?? label.text) !== node.label ||
      (box.link ?? null) !== (node.link ?? null)
    )
      throw new Error("FIELD_CONFLICT " + node.id + ".delete");
    if (
      [box, label].some((e) => e.locked || e.frameId || e.groupIds.length) ||
      label.boundElements?.length ||
      box.boundElements?.some(
        (e) => e.id !== label.id && !remove.includes(e.id),
      )
    )
      throw new Error("NODE_DEPENDENCY " + node.id);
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
        throw new Error("UNMANAGED_DEPENDENCY " + item.id);
    }
    if (remove.length >= items.length) throw new Error("SCENE_CLEAR");
  }

  return remove;
}

export async function diff(
  old: State,
  items: Element[],
  desired: Graph,
  layout?: Awaited<ReturnType<typeof plan>>,
) {
  verify(old, items);
  const byId = new Map(items.map((item) => [item.id, item]));
  const boxes = layout ?? (await plan(desired));
  const right = Math.max(...items.map((item) => item.x + item.width)) + 100;
  const remove = removals(old, items, desired, byId);
  const operations: Record<string, unknown>[] = [];
  if (remove.length) operations.push({ op: "delete", ids: remove });

  for (const [i, node] of desired.nodes.entries()) {
    const before = old.graph.nodes.find((m) => m.id === node.id);
    if (!before) {
      if (old.map[node.id] || byId.has(node.id))
        throw new Error("KEY_COLLISION");
      const box = boxes[i]!;
      operations.push({ op: "add", elements: [{ ...box, x: right + box.x! }] });
      continue;
    }
    const label = byId.get(old.labels[node.id]!)!;
    const box = byId.get(old.map[node.id]!)!;
    function mergeField(
      field: "text" | "link",
      target: string,
      previous: string | null,
      current: string | null | undefined,
      next: string | null,
    ) {
      if (previous === next || current === next) return;
      if (current !== previous)
        throw new Error("FIELD_CONFLICT " + node.id + "." + field);
      operations.push({ op: "update", id: target, set: { [field]: next } });
    }

    mergeField(
      "text",
      label.id,
      before.label,
      label.originalText ?? label.text,
      node.label,
    );
    mergeField(
      "link",
      box.id,
      before.link ?? null,
      box.link ?? null,
      node.link ?? null,
    );
    if (before.width !== node.width || before.height !== node.height)
      throw new Error("RESIZE_WITH_APPLY_EDITS");
  }
  for (const edge of desired.edges) {
    if (
      old.graph.edges.some(
        (m) => m.id === edge.id && m.from === edge.from && m.to === edge.to,
      )
    )
      continue;
    if (
      byId.has(edge.id) ||
      old.graph.nodes.some((node) => node.id === edge.id)
    )
      throw new Error("KEY_COLLISION");
    operations.push({
      op: "connect",
      id: edge.id,
      from: old.map[edge.from] ?? edge.from,
      to: old.map[edge.to] ?? edge.to,
    });
  }
  if (operations.length > 100) throw new Error("OPERATION_LIMIT");
  return { operations, remove };
}
