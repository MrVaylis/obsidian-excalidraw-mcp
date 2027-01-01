import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { shapeChange, adapt, note, route, adapterReceipt } from "./adapter.js";
import { open as present } from "./appearance.js";
import { edit, ids, normalizeEdit } from "./editor.js";
import { graph, id, plan } from "./graph.js";
import { relative, safePath, digest } from "./guard.js";
import { native } from "./native.js";
import { scene, inspect } from "./scene.js";
import { sync, managed } from "./sync.js";

const path = relative.refine((p) => p.endsWith(".excalidraw.md"));
const out = relative.refine((p) => /\.(png|svg)$/.test(p));
const write = { requestId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/) };
const target = { path, view: z.string().min(1).optional() };
const source = z.enum(["live", "disk", "auto"]).default("auto");
const revisionOrToken = z.string().min(1).max(500);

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

const MAX_INLINE_BYTES = 2 ** 21;
const MAX_INLINE_PIXELS = 8_000_000;

const exportPreviewSchema = z.object({
  ...write,
  ...target,
  source,
  out: out.optional(),
  theme: z.enum(["light", "dark"]).default("dark"),
  selectedOnly: z.boolean().optional(),
  area: z
    .strictObject({
      x: z.number(),
      y: z.number(),
      width: z.number().positive(),
      height: z.number().positive(),
    })
    .optional(),
  inline: z.boolean().default(false),
});

async function exportPreview({
  inline,
  out,
  ...request
}: z.infer<typeof exportPreviewSchema>) {
  const file = out ?? `${request.path}-${randomUUID()}.png`;
  if (inline && !file.endsWith(".png")) throw new Error("PNG_REQUIRED");
  const { result, failed } = await native("export", {
    ...request,
    out: file,
    overwrite: false,
    ...(inline
      ? { maxArtifactBytes: MAX_INLINE_BYTES, maxPixels: MAX_INLINE_PIXELS }
      : {}),
  });
  if (failed || !inline) return reply(result, failed);
  const bytes = await readFile(
    await safePath(process.env.OBSIDIAN_VAULT_PATH!, file),
  );
  if (
    bytes.length > MAX_INLINE_BYTES ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  )
    throw new Error("INVALID_PNG");
  return {
    content: [
      ...reply(result).content,
      {
        type: "image" as const,
        mimeType: "image/png",
        data: bytes.toString("base64"),
      },
    ],
  };
}

const deleteElementsSchema = z.object({
  ...target,
  ids,
  expectedRevision: revisionOrToken,
  confirm: revisionOrToken.optional(),
  requestId: write.requestId.optional(),
});

async function deleteElements({
  ids,
  confirm,
  requestId,
  expectedRevision,
  ...target
}: z.infer<typeof deleteElementsSchema>) {
  const { result, failed } = await native("read", {
    ...target,
    source: "live",
    limit: 200,
    detail: "elements",
  });
  if (failed) return reply(result, true);
  const scene = z
    .object({
      revision: z.literal(expectedRevision),
      total: z.number(),
      elements: z.array(
        z.object({
          id,
          groupIds: z.array(z.string()),
          frameId: z.string().nullable(),
          boundElements: z.array(z.unknown()).nullable(),
          containerId: z.string().nullish(),
          type: z.string(),
        }),
      ),
    })
    .parse(result.data);
  const selected = scene.elements.filter((e) => ids.includes(e.id));
  if (
    scene.total !== scene.elements.length ||
    ids.length >= scene.total ||
    selected.length !== ids.length ||
    selected.some(
      (e) =>
        e.groupIds.length ||
        e.frameId ||
        e.boundElements?.length ||
        e.containerId ||
        ["arrow", "frame", "image"].includes(e.type),
    )
  )
    throw new Error("DEPENDENCY_OR_CLEAR");
  const token = digest([target, expectedRevision, selected]);
  if (!confirm) return reply({ selected, confirm: token });
  if (confirm !== token || !requestId) throw new Error("CONFIRMATION_REQUIRED");
  return call("apply", {
    ...target,
    requestId,
    expectedRevision,
    operations: [{ op: "delete", ids }],
  });
}

export function registerTools(server: McpServer) {
  server.registerTool(
    "plan_graph",
    {
      description: "Offline ELK layout. No file writes.",
      inputSchema: graph.shape,
    },
    async (input) => reply(await plan(input)),
  );

  server.registerTool(
    "create_graph",
    {
      description:
        "Create a NEW native drawing. Save returned idMap for edits.",
      inputSchema: { ...write, path, ...graph.shape },
    },
    async ({ path, requestId, ...input }) =>
      call("create", { path, requestId, elements: await plan(input) }),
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
        revision: revisionOrToken.optional(),
      },
    },
    async (request) =>
      request.offset && !request.revision
        ? reply({ code: "REVISION_REQUIRED" }, true)
        : call("read", request),
  );

  server.registerTool(
    "selection",
    {
      description: "Read selected elements and bound label IDs.",
      inputSchema: target,
    },
    async (request) => call("selection", request),
  );

  server.registerTool(
    "apply_edits",
    {
      description: `Patch an open drawing at its live revision. Use real IDs. For a selected box, use its labelId in operations: [{"op":"update","id":"actualLabelId","set":{"text":"New label"}}]. Other operations: add, connect, group, ungroup, image. Re-read on stale revisions.`,
      inputSchema: {
        ...write,
        ...target,
        expectedRevision: revisionOrToken,
        operations: z.array(edit).min(1).max(100),
      },
    },
    async ({ operations, ...request }) =>
      call("apply", { ...request, operations: operations.map(normalizeEdit) }),
  );

  server.registerTool(
    "export_preview",
    {
      description:
        "Render PNG or SVG to a NEW vault file, without overwriting.",
      inputSchema: exportPreviewSchema.shape,
    },
    exportPreview,
  );

  server.registerTool(
    "receipt",
    {
      description:
        "Recover operation outcome after timeout. Inspect original persistence.",
      inputSchema: { ...write, adapter: z.boolean().default(false) },
    },
    async ({ adapter, requestId }) =>
      adapter
        ? reply(await adapterReceipt(requestId))
        : call("result", { requestId }),
  );

  server.registerTool(
    "open_drawing",
    {
      description:
        "Open a trusted drawing in Obsidian. Drawing scripts may run.",
      inputSchema: target,
    },
    async (request) => {
      const { result, failed } = await present(
        native,
        request.path,
        request.view,
      );
      return reply(result, failed);
    },
  );

  server.registerTool(
    "delete_elements",
    {
      description:
        "Preview independent IDs, then repeat with confirmation digest and requestId.",
      inputSchema: deleteElementsSchema.shape,
    },
    deleteElements,
  );

  server.registerTool(
    "inspect_drawing",
    {
      description: "Check graph bounds, overlaps, bindings and crossings.",
      inputSchema: {
        ...target,
        source: z.enum(["live", "disk"]).default("disk"),
      },
    },
    async (request) => {
      const data = await scene(request.path, request.source, request.view);
      return reply({ revision: data.revision, ...inspect(data.elements) });
    },
  );

  server.registerTool(
    "sync_graph",
    {
      description:
        "Plan a managed graph. Repeat with confirm and requestId to commit. Explicitly approve all removed arrow, label and box IDs.",
      inputSchema: {
        ...target,
        desired: managed,
        confirm: revisionOrToken.optional(),
        requestId: write.requestId.optional(),
        allowDelete: z.array(id).default([]),
        recover: z.boolean().optional(),
      },
    },
    async (request) => reply(await sync(request)),
  );

  server.registerTool(
    "reshape_path",
    {
      description:
        "Resize or bend an active arrow or line with relative points. Preserve bound endpoints. Requires EA 2.30.2.",
      inputSchema: {
        ...target,
        ...write,
        expectedRevision: revisionOrToken,
        change: route,
      },
    },
    async (request) => reply(await adapt(request)),
  );

  server.registerTool(
    "embed_note",
    {
      description:
        "Embed an existing vault Markdown note in an active drawing.",
      inputSchema: {
        ...target,
        ...write,
        expectedRevision: revisionOrToken,
        change: note,
      },
    },
    async (request) => reply(await adapt(request)),
  );

  server.registerTool(
    "edit_shape",
    {
      description:
        "Convert an independent geometric shape in place, or detach a standalone element from its specified frame.",
      inputSchema: {
        ...target,
        ...write,
        expectedRevision: revisionOrToken,
        change: shapeChange,
      },
    },
    async (request) => reply(await adapt(request)),
  );
}
