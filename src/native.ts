import { plainDrawing, plainSaveCommand } from "./format.js";
import { open as present } from "./appearance.js";
import { safePath, contracts, digest } from "./guard.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { join, resolve, basename } from "node:path";
import { access, stat, unlink, writeFile } from "node:fs/promises";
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
  if (requestId && result.requestId !== requestId && result.ok === true)
    throw Error("Receipt ID mismatch");
  const needsSave =
    command === "apply" || command === "create" || command === "export";
  return {
    result,
    failed:
      result.ok !== true ||
      result.status !== "completed" ||
      (needsSave &&
        (result.persistence !== "saved" || result.mutation !== "applied")),
  };
}

// Параллельное окно Obsidian может добавить строки журнала к ответу CLI.
export function cliOutput(raw: string) {
  const output = raw
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("Received CLI command ["))
    .join("\n")
    .trim();
  if (!output) throw Error("EMPTY_CLI_RESPONSE");
  return output;
}
export async function native(command: string, args: Record<string, unknown>) {
  const dir = process.env.OBSIDIAN_VAULT_PATH;
  if (!dir) throw Error("Configure OBSIDIAN_VAULT_PATH");
  const vault = process.env.OBSIDIAN_VAULT_ID || basename(resolve(dir));
  const bin =
    process.env.OBSIDIAN_BIN ||
    (process.platform === "win32" ? "Obsidian.com" : "obsidian");
  await access(join(dir, ".obsidian"));
  const invoke = async (...argv: string[]) =>
    promisify(execFile)(
      bin.endsWith(".cjs") ? process.execPath : bin,
      [...(bin.endsWith(".cjs") ? [bin] : []), "vault=" + vault, ...argv],
      { timeout: 45000, maxBuffer: 2 ** 21, windowsHide: true },
    )
      .then((r) => cliOutput(r.stdout))
      .catch((e) => {
        if (e.stdout) return cliOutput(String(e.stdout));
        throw e;
      });
  const actual = await invoke("vault", "info=path");
  if (!actual || resolve(actual) !== resolve(dir))
    throw Error("VAULT_MISMATCH");
  const status = parse(
    "status",
    await invoke("obsidian-excalidraw-plugin:status"),
  );
  const data = z
    .object({
      vault: z.literal(basename(resolve(dir))),
      apiVersion: z.literal(1),
      nativeCLI: z.literal(true),
      converter: z.boolean(),
      ready: z.boolean(),
    })
    .parse(status.result.data);
  if (command === "status") return status;
  const action = command === "adapter" ? "apply" : command;
  if (contracts[action]) {
    if (status.failed || !data.ready || !data.converter)
      throw Error("NOT_READY");
    const schema = parse(
      "schema",
      await invoke(
        "obsidian-excalidraw-plugin:schema",
        "json=" + JSON.stringify({ apiVersion: 1, action }),
      ),
    );
    const contract = z
      .object({
        command: z.literal(action),
        jsonSchema: z.object({}).passthrough(),
        inputLimitBytes: z.literal(2097152),
      })
      .parse(schema.result.data);
    if (schema.failed || digest(contract.jsonSchema) !== contracts[action])
      throw Error("INCOMPATIBLE_SCHEMA " + command);
  }
  for (const p of [args.path, args.out])
    if (typeof p === "string") await safePath(dir, p);
  if (Array.isArray(args.operations))
    for (const op of args.operations)
      if (op.asset) await safePath(dir, op.asset);
  if (command === "adapter") {
    if (
      z.object({ version: z.string() }).parse(status.result.data).version !==
      "2.30.2"
    )
      throw Error("EA_VERSION_UNSUPPORTED");
    const raw = await invoke("eval", "code=" + args.code);
    if (!/^=> [A-Za-z0-9_-]{1,64}$/.test(raw))
      throw Error("EA: " + raw.slice(0, 160));
    return {
      failed: false,
      result: receipt.parse({
        apiVersion: 1,
        command,
        ok: null,
        status: "pending",
        mutation: "unknown",
        persistence: "unknown",
        data: raw.slice(3),
      }),
    };
  }
  const preserve =
    command === "apply" &&
    typeof args.path === "string" &&
    (await plainDrawing(join(dir, args.path)));
  if (
    preserve &&
    z.object({ version: z.string() }).parse(status.result.data).version !==
      "2.30.2"
  )
    throw Error("PLAIN_FORMAT_UNSUPPORTED");
  const fresh =
    command === "create" &&
    typeof args.path === "string" &&
    (await stat(join(dir, args.path)).then(
      () => false,
      (e) => e.code === "ENOENT",
    ));
  const file = "ea-request-" + randomUUID() + ".json";
  const path = join(dir, file);
  const payload = JSON.stringify({ ...args, apiVersion: 1 });
  if (Buffer.byteLength(payload) > 2 * 1024 * 1024)
    throw Error("Request too large");
  const useFile = Object.keys(args).length > 0;
  if (useFile) await writeFile(path, payload, { flag: "wx", mode: 0o600 });
  try {
    const argv = [
      "obsidian-excalidraw-plugin:" + command,
      ...(useFile ? ["input=" + file] : []),
    ];
    // Obsidian indexes new files asynchronously. Retry only an explicit
    // input-file lookup failure, before the requested action can execute.
    for (let i = 0; ; i++) {
      const stdout = await invoke(...argv);
      const response = parse(command, stdout, args.requestId);
      if (preserve && !response.failed) {
        try {
          const drawing = String(args.path);
          const location = await safePath(dir, drawing);
          if (!(await plainDrawing(location))) {
            const outcome = await invoke(
              "eval",
              plainSaveCommand(drawing, response.result),
            );
            if (outcome !== "=> saved" || !(await plainDrawing(location)))
              throw Error("PLAIN_SAVE_UNCONFIRMED");
          }
          response.result.drawingFormat = "json";
        } catch {
          response.failed = true;
          response.result.formatError = "EDIT_SAVED_FORMAT_UNCONFIRMED";
        }
      }
      if (fresh && !response.failed) {
        try {
          const shown = await present(String(args.path), undefined, "dark");
          if (shown.failed) throw Error("OPEN_FAILED");
          response.result.appearance = { theme: "dark", zoom: 1 };
        } catch (e) {
          response.result.appearanceError = String(e);
          response.failed = true;
        }
      }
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
