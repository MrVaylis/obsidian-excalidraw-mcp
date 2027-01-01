import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { graph, id, plan } from "./graph.js";
import { native } from "./native.js";

const server = new McpServer({
  name: "obsidian-excalidraw-mcp",
  version: "0.1.0",
});
const relative = z
  .string()
  .max(512)
  .refine(
    (p) =>
      !/[\\:\x00-\x1f]/.test(p) &&
      p
        .split("/")
        .every(
          (x) => x && x.trim() === x && !x.startsWith(".") && !x.endsWith("."),
        ),
  );
const path = relative.refine((p) => p.endsWith(".excalidraw.md"));
const out = relative.refine((p) => /\.(png|svg)$/.test(p));
const write = { requestId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/) };
const target = { path, view: z.string().min(1).optional() };
const source = z.enum(["live", "disk", "auto"]).default("auto");
const limited = z.string().min(1).max(500);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const set = z
  .strictObject({
    text: limited.optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    strokeColor: color.optional(),
    backgroundColor: color.optional(),
    link: z
      .string()
      .regex(/^\[\[[^\[\]\r\n]+\]\]$/)
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
const edit = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("update"), id, set }),
  z.strictObject({ op: z.literal("connect"), from: id, to: id }),
  z.strictObject({
    op: z.literal("add"),
    elements: z
      .array(
        z.strictObject({
          id,
          type: z.literal("rectangle"),
          x: z.number(),
          y: z.number(),
          width: z.number().positive(),
          height: z.number().positive(),
          label: z.strictObject({ text: limited }),
        }),
      )
      .min(1)
      .max(100),
  }),
]);
function reply(data: unknown, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}
async function call(command: string, args: Record<string, unknown>) {
  const { result, failed } = await native(command, args);
  return reply(result, failed);
}
server.registerTool(
  "plan_graph",
  {
    description: "Offline ELK layout. No file writes.",
    inputSchema: graph.shape,
  },
  async (g) => reply(await plan(g)),
);
server.registerTool(
  "create_graph",
  {
    description: "Create a NEW native drawing. Save returned idMap for edits.",
    inputSchema: { ...write, path, ...graph.shape },
  },
  async ({ path, requestId, ...g }) =>
    call("create", { path, requestId, elements: await plan(g) }),
);
server.registerTool(
  "status",
  { description: "Check installed plugin readiness.", inputSchema: {} },
  async () => call("status", {}),
);
server.registerTool(
  "read_drawing",
  {
    description:
      "Read live before editing. Include revision for subsequent pages.",
    inputSchema: {
      ...target,
      source,
      detail: z.enum(["summary", "elements", "images"]).default("elements"),
      offset: z.int().nonnegative().optional(),
      limit: z.int().min(1).max(200).optional(),
      revision: limited.optional(),
    },
  },
  async (a) => call("read", a),
);
server.registerTool(
  "selection",
  {
    description: "Read selected elements and bound label IDs.",
    inputSchema: target,
  },
  async (a) => call("selection", a),
);
server.registerTool(
  "apply_edits",
  {
    description:
      "Patch an open drawing at its live revision. Use actual element IDs, and text ID for labels. Re-read on stale revisions.",
    inputSchema: {
      ...write,
      ...target,
      expectedRevision: limited,
      operations: z.array(edit).min(1).max(100),
    },
  },
  async (a) => call("apply", a),
);
server.registerTool(
  "export_preview",
  {
    description: "Render PNG or SVG to a NEW vault file, without overwriting.",
    inputSchema: { ...write, ...target, source, out },
  },
  async (a) => call("export", { ...a, overwrite: false }),
);
server.registerTool(
  "receipt",
  {
    description:
      "Recover operation outcome after timeout. Inspect original persistence.",
    inputSchema: write,
  },
  async (a) => call("result", a),
);
await server.connect(new StdioServerTransport());
