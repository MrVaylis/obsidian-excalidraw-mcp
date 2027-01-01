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

type Graph = z.infer<typeof graph>;

function validateGraph({ nodes, edges }: Graph) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const keys = new Set(nodeIds);
  if (keys.size !== nodes.length) throw new Error("Duplicate node id");
  for (const edge of edges) {
    if (!edge.id) continue;
    if (keys.has(edge.id)) throw new Error("Duplicate edge id");
    keys.add(edge.id);
  }

  const pairs = new Set<string>();
  for (const { from, to } of edges) {
    const pair = from + ":" + to;
    if (
      !nodeIds.has(from) ||
      !nodeIds.has(to) ||
      from === to ||
      pairs.has(pair)
    )
      throw new Error("Invalid edge " + pair);
    pairs.add(pair);
  }
}

function measureNode(node: Graph["nodes"][number]) {
  const width = node.width ?? 300;
  const charsPerLine = width / 16;
  const lines = node.label
    .split("\n")
    .reduce(
      (total, line) =>
        total + Math.max(1, Math.ceil(line.length / charsPerLine)),
      0,
    );
  return {
    id: node.id,
    width,
    height: Math.max(node.height ?? 92, 36 + 28 * lines),
  };
}

export async function plan(input: Graph) {
  validateGraph(input);
  const { nodes, edges, direction } = input;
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
    children: nodes.map(measureNode),
    edges: edges.map((e, i) => ({
      id: "@" + i,
      sources: [e.from],
      targets: [e.to],
    })),
  });
  const nodesById = new Map(layout.children!.map((node) => [node.id, node]));
  const edgesById = new Map(layout.edges!.map((edge) => [edge.id, edge]));
  const boxes = nodes.map((node) => {
    const box = nodesById.get(node.id)!;
    return {
      type: "rectangle",
      id: node.id,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      roughness: 0,
      strokeColor: "#1864ab",
      backgroundColor: "#d0ebff",
      fillStyle: "solid",
      label: { text: node.label, fontSize: 18, fontFamily: 2 },
      link: node.link,
    };
  });
  const arrows = edges.map(({ id, from, to }, i) => {
    const section = edgesById.get("@" + i)?.sections?.[0];
    if (!section) throw new Error("No route for " + from + " -> " + to);
    const { startPoint: p, bendPoints = [], endPoint } = section;
    return {
      type: "arrow",
      id,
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
