import { z } from "zod";

import { MAX_SEGMENTS, smoothPath, type Point } from "./curves.js";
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
    if (failed) throw new Error(JSON.stringify(result.error));
    const data = z
      .object({
        revision: z.string(),
        total: z.number(),
        elements: z.array(element),
      })
      .parse(result.data);
    if (revision && data.revision !== revision)
      throw new Error("STALE_REVISION");
    revision = data.revision;
    elements.push(...data.elements);
    if (elements.length === data.total) return { revision, elements };
    if (!data.elements.length) break;
  }
  throw new Error("PAGE_LIMIT");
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

type Segment = { a: Point; b: Point; prev: Point | undefined; id: string };
type Inspection = {
  byId: Map<string, Element>;
  obstacles: Element[];
  segments: Segment[];
  defects: Set<string>;
  crossings: Set<string>;
};

function overlaps(left: Element, right: Element) {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

function outside(child: Element, parent: Element, margin = 0) {
  return (
    child.x < parent.x - margin ||
    child.y < parent.y - margin ||
    child.x + child.width > parent.x + parent.width + margin ||
    child.y + child.height > parent.y + parent.height + margin
  );
}

function checkContainers(item: Element, { byId, defects }: Inspection) {
  if (item.frameId) {
    const frame = byId.get(item.frameId);
    if (!frame || outside(item, frame)) defects.add("frame " + item.id);
  }
  if (!item.containerId) return;
  const container = byId.get(item.containerId);
  if (!container?.boundElements?.some((bound) => bound.id === item.id)) {
    defects.add("unbound " + item.id);
  } else if (container.type !== "arrow" && outside(item, container, 1)) {
    defects.add("overflow " + item.id);
  }
}

function inspectRoute(
  line: Element,
  { byId: map, obstacles, segments, defects, crossings }: Inspection,
) {
  const ends = [line.startBinding?.elementId, line.endBinding?.elementId];
  if (
    line.type === "arrow" &&
    ends.some(
      (id) => !id || !map.get(id)?.boundElements?.some((t) => t.id === line.id),
    )
  )
    defects.add("binding " + line.id);
  const vertices: Point[] = (line.points ?? []).map(([x, y]) => [
    x + line.x,
    y + line.y,
  ]);
  const points =
    line.roundness && !line.elbowed ? smoothPath(vertices) : vertices;
  if (segments.length + points.length - 1 > MAX_SEGMENTS)
    throw new Error("INSPECTION_SEGMENT_LIMIT");
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    for (const box of obstacles)
      if (!ends.includes(box.id) && through(a, b, box))
        defects.add("route " + line.id + " " + box.id);
    const prev = points[i - 2];
    for (const s of segments) {
      if (s.id === line.id) continue;
      if (
        crosses(a, b, s.a, s.b) ||
        crossesAtVertex(prev, a, b, s.a, s.b) ||
        crossesAtVertex(s.prev, s.a, s.b, a, b)
      )
        crossings.add(s.id + " " + line.id);
    }
    segments.push({ a, b, prev, id: line.id });
  }
}

function isBox(element: Element) {
  return (
    ["rectangle", "ellipse", "diamond", "image", "embeddable"].includes(
      element.type,
    ) ||
    (element.type === "text" && !element.containerId)
  );
}

function titleBounds(frame: Element) {
  return {
    ...frame,
    y: frame.y - 24,
    width: Math.min(frame.width, 12 + Array.from(frame.name!).length * 9),
    height: 22,
  };
}

export function inspect(elements: Element[]) {
  const boxes = elements.filter(isBox);
  const titles = elements
    .filter((e) => e.type === "frame" && e.name)
    .map(titleBounds);
  const defects = new Set<string>();
  const crossings = new Set<string>();
  const inspection: Inspection = {
    byId: new Map(elements.map((e) => [e.id, e])),
    obstacles: [...boxes, ...titles],
    segments: [],
    defects,
    crossings,
  };

  for (const title of titles) {
    for (const box of boxes) {
      if (overlaps(title, box))
        defects.add("frame-title " + title.id + " " + box.id);
    }
  }
  for (const [index, box] of boxes.entries()) {
    for (let j = index + 1; j < boxes.length; j++) {
      const other = boxes[j]!;
      if (overlaps(box, other))
        defects.add("overlap " + box.id + " " + other.id);
    }
  }
  for (const item of elements) {
    checkContainers(item, inspection);
    if (item.type === "arrow" || item.type === "line")
      inspectRoute(item, inspection);
  }
  return { defects: [...defects], crossings: [...crossings] };
}
