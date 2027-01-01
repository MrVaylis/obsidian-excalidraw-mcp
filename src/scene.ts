import { smoothPath, type Point } from "./curves.js";
import { z } from "zod";
import { native } from "./native.js";

const point = z.tuple([z.number(), z.number()]);
const binding = z.object({ elementId: z.string() }).nullish();
const element = z
  .object({
    id: z.string(),
    type: z.string(),
    name: z.string().nullish(),
    roundness: z.object({ type: z.number() }).nullish(),
    elbowed: z.boolean().optional(),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    text: z.string().optional(),
    originalText: z.string().optional(),
    link: z.string().nullish(),
    containerId: z.string().nullish(),
    frameId: z.string().nullish(),
    groupIds: z.array(z.string()),
    boundElements: z.array(z.object({ id: z.string() })).nullable(),
    points: z.array(point).optional(),
    startBinding: binding,
    endBinding: binding,
  })
  .passthrough();
export type Element = z.infer<typeof element>;
export async function scene(
  path: string,
  source: "live" | "disk",
  view?: string,
) {
  const elements: Element[] = [];
  let revision: string | undefined;
  for (let page = 0; page < 10; page++) {
    const { result, failed } = await native("read", {
      path,
      source,
      view,
      revision,
      offset: elements.length,
      limit: 200,
      detail: "elements",
    });
    if (failed) throw Error(JSON.stringify(result.error));
    const data = z
      .object({
        revision: z.string(),
        total: z.number(),
        elements: z.array(element),
      })
      .parse(result.data);
    if (revision && data.revision !== revision) throw Error("STALE_REVISION");
    revision = data.revision;
    elements.push(...data.elements);
    if (elements.length === data.total) return { revision, elements };
    if (!data.elements.length) break;
  }
  throw Error("PAGE_LIMIT");
}

function turn(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}
function crosses(a: Point, b: Point, c: Point, d: Point) {
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}
// Вершина разбиения может лежать точно на пересекаемом отрезке.
function crossesAtVertex(
  prev: Point | undefined,
  at: Point,
  next: Point,
  a: Point,
  b: Point,
) {
  if (!prev || turn(a, b, at) !== 0) return false;
  const interior =
    (at[0] - a[0]) * (at[0] - b[0]) + (at[1] - a[1]) * (at[1] - b[1]) < 0;
  return interior && turn(a, b, prev) * turn(a, b, next) < 0;
}
function through(a: Point, b: Point, e: Element) {
  let lo = 0,
    hi = 1;
  for (const i of [0, 1] as const) {
    const start = i ? e.y : e.x,
      end = start + (i ? e.height : e.width);
    const delta = b[i] - a[i];
    if (!delta) {
      if (a[i] <= start || a[i] >= end) return false;
      continue;
    }
    const u = (start - a[i]) / delta,
      v = (end - a[i]) / delta;
    lo = Math.max(lo, Math.min(u, v));
    hi = Math.min(hi, Math.max(u, v));
  }
  return lo < hi;
}
export function inspect(elements: Element[]) {
  const boxes = elements.filter(
    (e) =>
      ["rectangle", "ellipse", "diamond", "image", "embeddable"].includes(
        e.type,
      ) ||
      (e.type === "text" && !e.containerId),
  );
  const defects = new Set<string>(),
    crossings = new Set<string>();
  const titles = elements
    .filter((e) => e.type === "frame" && e.name)
    .map((e) => ({
      ...e,
      y: e.y - 24,
      width: Math.min(e.width, 12 + Array.from(e.name!).length * 9),
      height: 22,
    }));
  for (const title of titles)
    for (const box of boxes) {
      if (
        title.x < box.x + box.width &&
        box.x < title.x + title.width &&
        title.y < box.y + box.height &&
        box.y < title.y + title.height
      )
        defects.add("frame-title " + title.id + " " + box.id);
    }
  const obstacles = [...boxes, ...titles];
  const segments: {
    a: Point;
    b: Point;
    prev: Point | undefined;
    id: string;
  }[] = [];
  const map = new Map(elements.map((e) => [e.id, e]));
  for (const [i, e] of boxes.entries())
    for (const b of boxes.slice(i + 1)) {
      if (
        e.x < b.x + b.width &&
        b.x < e.x + e.width &&
        e.y < b.y + b.height &&
        b.y < e.y + e.height
      )
        defects.add("overlap " + e.id + " " + b.id);
    }
  for (const e of elements) {
    if (e.frameId) {
      const f = map.get(e.frameId);
      if (
        !f ||
        e.x < f.x ||
        e.y < f.y ||
        e.x + e.width > f.x + f.width ||
        e.y + e.height > f.y + f.height
      )
        defects.add("frame " + e.id);
    }
    if (e.containerId) {
      const b = map.get(e.containerId);
      if (!b || !b.boundElements?.some((t) => t.id === e.id))
        defects.add("unbound " + e.id);
      else if (
        b.type !== "arrow" &&
        (e.x < b.x - 1 ||
          e.y < b.y - 1 ||
          e.x + e.width > b.x + b.width + 1 ||
          e.y + e.height > b.y + b.height + 1)
      )
        defects.add("overflow " + e.id);
    }
    if (e.type !== "arrow" && e.type !== "line") continue;
    const ends = [e.startBinding?.elementId, e.endBinding?.elementId];
    if (
      e.type === "arrow" &&
      ends.some(
        (id) => !id || !map.get(id)?.boundElements?.some((t) => t.id === e.id),
      )
    )
      defects.add("binding " + e.id);
    const vertices: Point[] = (e.points ?? []).map(([x, y]) => [
      x + e.x,
      y + e.y,
    ]);
    const points = e.roundness && !e.elbowed ? smoothPath(vertices) : vertices;
    if (segments.length + points.length - 1 > 8192)
      throw Error("INSPECTION_SEGMENT_LIMIT");
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!;
      for (const box of obstacles)
        if (!ends.includes(box.id) && through(a, b, box))
          defects.add("route " + e.id + " " + box.id);
      const prev = points[i - 2];
      for (const s of segments) {
        if (s.id === e.id) continue;
        if (
          crosses(a, b, s.a, s.b) ||
          crossesAtVertex(prev, a, b, s.a, s.b) ||
          crossesAtVertex(s.prev, s.a, s.b, a, b)
        )
          crossings.add(s.id + " " + e.id);
      }
      segments.push({ a, b, prev, id: e.id });
    }
  }
  return { defects: [...defects], crossings: [...crossings] };
}
