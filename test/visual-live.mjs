import { randomUUID } from "node:crypto";
import { fresh, connect } from "./client.mjs";
const client = await connect();
const nodes = Array.from({ length: 40 }, (_, i) => ({
  id: "n" + i,
  label:
    i === 1
      ? "Длинная подпись для проверки переноса строки в узком контейнере"
      : "Узел " + i,
  width: i % 3 === 0 ? 240 : 300,
}));
const tree = nodes
  .slice(1)
  .map((n, i) => ({ from: "n" + Math.floor(i / 3), to: n.id }));
const dag = [...tree.slice(0, 4), { from: "n2", to: "n4" }];
let errors = 0;
try {
  for (const [name, edges] of Object.entries({
    tree,
    dag,
    cycle: [...dag, { from: "n4", to: "n0" }],
  })) {
    for (const direction of ["DOWN", "RIGHT"]) {
      let previous = Infinity;
      for (let attempt = 0; attempt < 2; attempt++) {
        const path = fresh();
        const input = nodes
          .slice(0, name === "tree" ? 40 : 5)
          .map((n) => ({ ...n, width: n.width + attempt * 180 }));
        await client.run("create_graph", {
          path,
          nodes: input,
          edges,
          direction,
          requestId: randomUUID(),
        });
        for (const theme of ["dark", "light"]) {
          await client.run("export_preview", {
            path,
            source: "disk",
            requestId: randomUUID(),
            theme,
            out: path + "-" + theme + ".png",
          });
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
        if (!defects.length) break;
        if (attempt || defects.length >= previous) {
          errors++;
          break;
        }
        previous = defects.length;
      }
    }
  }
} finally {
  await client.close();
}
if (errors) throw Error("Unresolved visual defects: " + errors);
