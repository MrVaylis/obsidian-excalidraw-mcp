import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const rename = fs.rename;
// Прерываем только тестовый сервер при замене карты после проверки disk.
fs.rename = async function (source, target) {
  if (
    typeof source === "string" &&
    typeof target === "string" &&
    /^[a-f0-9]{64}\.json$/.test(basename(target)) &&
    source.startsWith(target + ".")
  ) {
    const journal = JSON.parse(await fs.readFile(target + ".pending", "utf8"));
    if (
      journal.command === "apply" &&
      journal.desired.nodes[0].label === "После сбоя"
    ) {
      process.kill(process.pid, "SIGKILL");
    }
  }
  return rename(source, target);
};
syncBuiltinESMExports();
