import { z } from "zod";

import { id } from "./graph.js";
import { relative } from "./guard.js";

const text = z.string().min(1).max(500);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const coordinate = z.number().min(-1e6).max(1e6);
const size = z.number().positive().max(1e5);
const style = {
  strokeColor: color.optional(),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
  angle: z.number().min(-6.284).max(6.284).optional(),
  locked: z.boolean().optional(),
  backgroundColor: color.optional(),
  strokeWidth: size.optional(),
  fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
  opacity: z.int().min(0).max(100).optional(),
  roughness: z.int().min(0).max(2).optional(),
  link: z
    .string()
    .max(500)
    .regex(/^\[\[[^\[\]\r\n]+\]\]$/)
    .optional(),
};
const base = { id, x: coordinate, y: coordinate, ...style };
const dimensions = { width: size, height: size };
const label = z.strictObject({ text, fontSize: size.optional() }).optional();
const endpoint = z.strictObject({ id }).optional();
const element = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    ...dimensions,
    type: z.literal("stickynote"),
    label: z.strictObject({ text, fontSize: size.optional() }),
  }),
  z.strictObject({
    ...base,
    ...dimensions,
    type: z.enum(["rectangle", "ellipse", "diamond"]),
    label,
  }),
  z.strictObject({
    ...base,
    type: z.literal("text"),
    text,
    fontSize: size.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.enum(["arrow", "line"]),
    points: z.array(z.array(coordinate).length(2)).min(2).max(256),
    roundness: z
      .strictObject({ type: z.literal(2) })
      .nullable()
      .optional(),
    start: endpoint,
    end: endpoint,
    label,
  }),
  z.strictObject({
    ...base,
    type: z.literal("frame"),
    name: text.optional(),
    children: z.array(id).min(1).max(100),
  }),
]);
export const ids = z
  .array(id)
  .min(1)
  .max(100)
  .refine((values) => new Set(values).size === values.length);
export const edit = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("update"),
    id,
    set: z
      .strictObject({
        ...style,
        text: text.optional(),
        x: coordinate.optional(),
        y: coordinate.optional(),
        width: size.optional(),
        height: size.optional(),
        fontSize: z.number().min(1).max(512).optional(),
        fontFamily: z.int().min(1).max(12).optional(),
        textAlign: z.enum(["left", "center", "right"]).optional(),
        verticalAlign: z.enum(["top", "middle", "bottom"]).optional(),
      })
      .refine((v) => Object.keys(v).length > 0),
  }),
  z
    .strictObject({
      op: z.literal("connect"),
      id: id.optional(),
      from: id,
      to: id,
    })
    .refine((v) => v.from !== v.to),
  z.strictObject({
    op: z.literal("add"),
    elements: z.array(element).min(1).max(100),
  }),
  z.strictObject({
    op: z.literal("group"),
    ids: ids.refine((values) => values.length >= 2),
  }),
  z.strictObject({ op: z.literal("ungroup"), ids, groupId: id }),
  z.strictObject({
    op: z.literal("image"),
    id,
    asset: relative.refine((p) => /\.(png|jpe?g|webp)$/i.test(p)),
    x: coordinate,
    y: coordinate,
  }),
]);

export function normalizeEdit(operation: z.infer<typeof edit>) {
  if (operation.op !== "add") return operation;
  const elements = operation.elements.map((item) => {
    if (item.type !== "line") return item;
    const span = (axis: 0 | 1) => {
      const values = item.points.map((point) => point[axis]!);
      return Math.max(...values) - Math.min(...values);
    };
    return { ...item, width: span(0), height: span(1) };
  });
  return { ...operation, elements };
}
