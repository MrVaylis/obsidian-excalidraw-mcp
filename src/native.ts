import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { join, resolve, basename } from "node:path";
import { access, unlink, writeFile } from "node:fs/promises";
import { z } from "zod";

const receipt = z
  .object({
    apiVersion: z.literal(1),
    command: z.string(),
    ok: z.boolean().nullable(),
    status: z.enum(["completed", "pending", "failed"]),
    persistence: z.string(),
    mutation: z.string(),
    requestId: z.string().optional(),
  })
  .passthrough();
export function parse(command: string, raw: string, requestId?: unknown) {
  const result = receipt.parse(JSON.parse(raw.trim()));
  if (result.command !== command && command !== "result")
    throw Error("Unexpected native command");
  if (
    requestId &&
    result.requestId !== requestId &&
    result.ok === true &&
    command !== "result"
  )
    throw Error("Receipt ID mismatch");
  const needsSave = command === "apply" || command === "create";
  return {
    result,
    failed:
      result.ok !== true ||
      result.status !== "completed" ||
      (needsSave && result.persistence !== "saved"),
  };
}

export async function native(command: string, args: Record<string, unknown>) {
  const dir = process.env.OBSIDIAN_VAULT_PATH;
  if (!dir) throw Error("Configure OBSIDIAN_VAULT_PATH");
  const vault = process.env.OBSIDIAN_VAULT_ID || basename(resolve(dir));
  const bin =
    process.env.OBSIDIAN_BIN ||
    (process.platform === "win32" ? "Obsidian.com" : "obsidian");
  await access(join(dir, ".obsidian"));
  const file = "ea-request-" + randomUUID() + ".json";
  const path = join(dir, file);
  const payload = JSON.stringify({ ...args, apiVersion: 1 });
  if (Buffer.byteLength(payload) > 2 * 1024 * 1024)
    throw Error("Request too large");
  const useFile = Object.keys(args).length > 0;
  if (useFile) await writeFile(path, payload, { flag: "wx", mode: 0o600 });
  try {
    const argv = [
      "vault=" + vault,
      "obsidian-excalidraw-plugin:" + command,
      ...(useFile ? ["input=" + file] : []),
    ];
    // Obsidian indexes new files asynchronously. Retry only an explicit
    // input-file lookup failure, before the requested action can execute.
    for (let i = 0; ; i++) {
      const stdout = await promisify(execFile)(bin, argv, {
        timeout: 45000,
        maxBuffer: 2 ** 21,
        windowsHide: true,
      })
        .then((r) => r.stdout)
        .catch((e) => {
          if (e.stdout) return String(e.stdout);
          throw e;
        });
      const response = parse(command, stdout, args.requestId);
      const err = z
        .object({ code: z.literal("NOT_FOUND"), field: z.literal("input") })
        .safeParse(response.result.error);
      if (
        !useFile ||
        !err.success ||
        i >= 3 ||
        response.result.mutation !== "not-applied" ||
        response.result.ok !== false
      )
        return response;
      await new Promise((resolve) => setTimeout(resolve, 200 * (i + 1)));
    }
  } catch (e) {
    const out = (e as { stdout?: string }).stdout;
    if (out) {
      try {
        return parse(command, out, args.requestId);
      } catch {
        /* unknown outcome */
      }
    }
    const info = (e as { code?: string }).code || "invalid response";
    throw Error(
      "Native CLI: " +
        info +
        (args.requestId
          ? ". Verify receipt before retrying: " + args.requestId
          : ""),
    );
  } finally {
    if (useFile) await unlink(path);
  }
}
