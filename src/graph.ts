import ELK from "elkjs/lib/elk.bundled.js";
import { z } from "zod";

export const id = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .refine((v) => !["constructor", "prototype", "__proto__"].includes(v));
const link = z
  .string()
  .regex(/^\[\[[^\[\]\r\n]+\]\]$/)
  .max(500);
export const graph = z.strictObject({
  nodes: z
    .array(
      z.strictObject({
        id,
        label: z.string().trim().min(1).max(120),
        link: link.optional(),
        width: z.number().min(160).max(900).optional(),
        height: z.number().min(92).max(900).optional(),
      }),
    )
    .min(1)
    .max(160),
  edges: z
    .array(z.strictObject({ id: id.optional(), from: id, to: id }))
    .max(320),
  direction: z.enum(["DOWN", "RIGHT"]).default("DOWN"),
});

export async function plan(input: z.infer<typeof graph>) {
  const { nodes, edges, direction } = input;
  const keys = new Set(nodes.map((n) => n.id));
  if (keys.size !== nodes.length) throw Error("Duplicate node id");
  for (const edge of edges)
    if (edge.id) {
      if (keys.has(edge.id)) throw Error("Duplicate edge id");
      keys.add(edge.id);
    }
  const pairs = new Set<string>();
  for (const { from, to } of edges) {
    const pair = from + ":" + to;
    if (
      !nodes.some((n) => n.id === from) ||
      !nodes.some((n) => n.id === to) ||
      from === to ||
      pairs.has(pair)
    )
      throw Error("Invalid edge " + pair);
    pairs.add(pair);
  }
  const layout = await new ELK.default().layout<
    import("elkjs/lib/elk-api.js").ElkNode
  >({
    id: "@root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.spacing.nodeNode": "50",
      "elk.layered.spacing.nodeNodeBetweenLayers": "95",
      "elk.edgeRouting": "ORTHOGONAL",
    },
    children: nodes.map((n) => ({
      id: n.id,
      width: n.width ?? 300,
      height: Math.max(
        n.height ?? 92,
        36 +
          28 *
            n.label
              .split("\n")
              .reduce(
                (k, l) =>
                  k +
                  Math.max(1, Math.ceil(l.length / ((n.width ?? 300) / 16))),
                0,
              ),
      ),
    })),
    edges: edges.map((e, i) => ({
      id: "@" + i,
      sources: [e.from],
      targets: [e.to],
    })),
  });
  const boxes = nodes.map((n) => {
    const b = layout.children!.find((b) => b.id === n.id)!;
    return {
      type: "rectangle",
      id: n.id,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      roughness: 0,
      strokeColor: "#1864ab",
      backgroundColor: "#d0ebff",
      fillStyle: "solid",
      label: { text: n.label, fontSize: 18, fontFamily: 2 },
      link: n.link,
    };
  });
  const arrows = edges.map(({ from, to }, i) => {
    const section = layout.edges!.find((e) => e.id === "@" + i)?.sections?.[0];
    if (!section) throw Error("No route for " + from + " -> " + to);
    const { startPoint: p, bendPoints = [], endPoint } = section;
    return {
      type: "arrow",
      id: edges[i]?.id,
      x: p.x,
      y: p.y,
      roughness: 0,
      start: { id: from },
      end: { id: to },
      endArrowhead: "arrow",
      points: [p, ...bendPoints, endPoint].map((q) => [q.x - p.x, q.y - p.y]),
    };
  });
  return [...boxes, ...arrows];
}
