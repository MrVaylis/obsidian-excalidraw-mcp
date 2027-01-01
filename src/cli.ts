import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join, resolve, basename } from "node:path";
import { promisify } from "node:util";

import { z } from "zod";

import { contracts, digest, safePath } from "./guard.js";

export const INPUT_LIMIT = 2 ** 21;
const CLI_TIMEOUT_MS = 45_000;
const runFile = promisify(execFile);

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
    throw new Error("Unexpected native command");
  if (requestId && result.requestId !== requestId && result.ok === true)
    throw new Error("Receipt ID mismatch");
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

export type NativeResponse = ReturnType<typeof parse>;
export type Arguments = Record<string, unknown>;
export type Invoke = (...argv: string[]) => Promise<string>;

// Параллельное окно Obsidian может добавить строки журнала к ответу CLI.
export function cliOutput(raw: string) {
  const output = raw
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("Received CLI command ["))
    .join("\n")
    .trim();
  if (!output) throw new Error("EMPTY_CLI_RESPONSE");
  return output;
}

export async function connectVault() {
  const dir = process.env.OBSIDIAN_VAULT_PATH;
  if (!dir) throw new Error("Configure OBSIDIAN_VAULT_PATH");
  const vault = process.env.OBSIDIAN_VAULT_ID || basename(resolve(dir));
  const bin =
    process.env.OBSIDIAN_BIN ||
    (process.platform === "win32" ? "Obsidian.com" : "obsidian");
  await access(join(dir, ".obsidian"));
  const isScript = bin.endsWith(".cjs");
  const executable = isScript ? process.execPath : bin;
  const prefix = isScript ? [bin] : [];

  const invoke: Invoke = async (...argv) =>
    runFile(executable, [...prefix, "vault=" + vault, ...argv], {
      timeout: CLI_TIMEOUT_MS,
      maxBuffer: INPUT_LIMIT,
      windowsHide: true,
    })
      .then(({ stdout }) => cliOutput(stdout))
      .catch((e) => {
        if (e.stdout) return cliOutput(String(e.stdout));
        throw e;
      });
  const actual = await invoke("vault", "info=path");
  if (!actual || resolve(actual) !== resolve(dir))
    throw new Error("VAULT_MISMATCH");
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

  return { dir, invoke, status, data };
}

export type VaultSession = Awaited<ReturnType<typeof connectVault>>;

export async function verifyContract(
  command: string,
  { status, data, invoke }: VaultSession,
) {
  const action = command === "adapter" ? "apply" : command;
  if (!contracts[action]) return;
  if (status.failed || !data.ready || !data.converter)
    throw new Error("NOT_READY");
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
      inputLimitBytes: z.literal(INPUT_LIMIT),
    })
    .parse(schema.result.data);
  if (schema.failed || digest(contract.jsonSchema) !== contracts[action])
    throw new Error("INCOMPATIBLE_SCHEMA " + command);
}

export async function validatePaths(dir: string, args: Arguments) {
  for (const path of [args.path, args.out]) {
    if (typeof path === "string") await safePath(dir, path);
  }
  if (!Array.isArray(args.operations)) return;
  for (const operation of args.operations) {
    if (operation.asset) await safePath(dir, operation.asset);
  }
}

export function requireSupportedEA(status: NativeResponse, code: string) {
  const { version } = z
    .object({ version: z.string() })
    .parse(status.result.data);
  if (version !== "2.30.2") throw new Error(code);
}

export async function invokeAdapter(
  { status, invoke }: VaultSession,
  code: unknown,
): Promise<NativeResponse> {
  requireSupportedEA(status, "EA_VERSION_UNSUPPORTED");
  const raw = await invoke("eval", "code=" + String(code));
  if (!/^=> [A-Za-z0-9_-]{1,64}$/.test(raw))
    throw new Error("EA: " + raw.slice(0, 160));
  return {
    failed: false,
    result: receipt.parse({
      apiVersion: 1,
      command: "adapter",
      ok: null,
      status: "pending",
      mutation: "unknown",
      persistence: "unknown",
      data: raw.slice(3),
    }),
  };
}
