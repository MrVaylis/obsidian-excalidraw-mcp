import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { bytes, fresh, connect } from "./client.mjs";
import { boundedReview } from "./review.mjs";

const client = await connect();
const nodes = Array.from({ length: 40 }, (_, i) => ({
  id: "n" + i,
  label:
    i === 1
      ? "Длинная подпись для проверки переноса строки в узком контейнере"
      : "Узел " + i,
  width: i === 1 ? 260 : 160 + (i % 3) * 15,
}));
// Пять уровней с 1, 3, 6, 12 и 18 узлами.
function parent(i) {
  if (i <= 3) return 0;
  if (i <= 9) return 1 + Math.floor((i - 4) / 2);
  if (i <= 21) return 4 + Math.floor((i - 10) / 2);
  return 10 + Math.floor(((i - 22) * 12) / 18);
}

const tree = nodes
  .slice(1)
  .map((n, i) => ({ from: "n" + parent(i + 1), to: n.id }));
const dag = [...tree.slice(0, 4), { from: "n2", to: "n4" }];
let errors = 0;

try {
  for (const [name, edges] of Object.entries({
    tree,
    dag,
    cycle: [...dag, { from: "n4", to: "n0" }],
  })) {
    for (const direction of ["DOWN", "RIGHT"]) {
      const review = await boundedReview(async (attempt) => {
        const path = fresh();
        const input = nodes
          .slice(0, name === "tree" ? 40 : 5)
          .map((n) => ({ ...n, width: n.width + attempt * 180 }));
        const created = await client.run("create_graph", {
          path,
          nodes: input,
          edges,
          direction,
          requestId: randomUUID(),
        });
        const boxes = Object.values(created.data.idMap);
        if (name === "dag") {
          const { data } = await client.run("read_drawing", {
            path,
            source: "live",
          });
          const right = Math.max(...data.elements.map((e) => e.x + e.width));
          await client.run("apply_edits", {
            path,
            expectedRevision: data.revision,
            requestId: randomUUID(),
            operations: [
              {
                op: "add",
                elements: [
                  {
                    id: "manual",
                    type: "ellipse",
                    x: right + 55,
                    y: 35,
                    width: 188,
                    height: 106,
                    roughness: 0,
                    label: { text: "Ручной блок", fontSize: 17 },
                  },
                ],
              },
            ],
          });
        }
        const { data } = await client.run("read_drawing", {
          path,
          source: "disk",
          limit: 200,
        });
        assert.ok(boxes.every((id) => data.elements.some((e) => e.id === id)));
        assert.equal(data.types.arrow, edges.length);
        for (const node of input) {
          const label = data.elements.find(
            (e) => e.containerId === created.data.idMap[node.id],
          );
          assert.equal(label.originalText, node.label);
        }
        for (const theme of ["dark", "light"])
          for (const format of ["png", "svg"]) {
            const out = path + "-" + theme + "." + format;
            const response = await client.run("export_preview", {
              path,
              source: "disk",
              requestId: randomUUID(),
              theme,
              out,
            });
            assert.equal(response.data.theme, theme);
            assert.equal(response.data.format, format);
            assert.equal(response.data.bytes, (await bytes(out)).length);
          }
        const { defects, crossings } = await client.run("inspect_drawing", {
          path,
        });
        console.log(
          "CASE",
          name,
          direction,
          path,
          defects.length,
          crossings.length,
        );
        return { path, defects, crossings };
      });
      if (review.status !== "clear") {
        errors++;
        console.error(review);
      }
    }
  }
} finally {
  await client.close();
}
if (errors) throw new Error("Unresolved visual defects: " + errors);
