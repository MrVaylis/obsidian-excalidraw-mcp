import { randomUUID } from "node:crypto";
import { stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { open as present } from "./appearance.js";
import {
  connectVault,
  INPUT_LIMIT,
  invokeAdapter,
  parse,
  requireSupportedEA,
  validatePaths,
  verifyContract,
  type Arguments,
  type Invoke,
  type NativeResponse,
  type VaultSession,
} from "./cli.js";
import { plainDrawing, plainSaveCommand } from "./format.js";
import { safePath } from "./guard.js";

export { parse, cliOutput } from "./cli.js";

const missingInput = z.object({
  code: z.literal("NOT_FOUND"),
  field: z.literal("input"),
});
const retryDelaysMs = [200, 400, 600];

// Повтор допустим только до исполнения, пока Obsidian не проиндексировал входной файл.
async function sendRequest(
  invoke: Invoke,
  argv: string[],
  command: string,
  requestId: unknown,
  usesFile: boolean,
) {
  for (let attempt = 0; ; attempt++) {
    const response = parse(command, await invoke(...argv), requestId);
    const { result } = response;
    const delay = retryDelaysMs[attempt];
    const retry =
      usesFile &&
      result.ok === false &&
      result.mutation === "not-applied" &&
      missingInput.safeParse(result.error).success;
    if (!retry || delay === undefined) return response;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function ensurePlainFormat(
  response: NativeResponse,
  drawing: string,
  { dir, invoke }: VaultSession,
) {
  try {
    const location = await safePath(dir, drawing);
    if (!(await plainDrawing(location))) {
      const outcome = await invoke(
        "eval",
        plainSaveCommand(drawing, response.result),
      );
      if (outcome !== "=> saved" || !(await plainDrawing(location)))
        throw new Error("PLAIN_SAVE_UNCONFIRMED");
    }
    response.result.drawingFormat = "json";
  } catch {
    response.failed = true;
    response.result.formatError = "EDIT_SAVED_FORMAT_UNCONFIRMED";
  }
}

async function showNewDrawing(response: NativeResponse, drawing: string) {
  try {
    const shown = await present(native, drawing, undefined, "dark");
    if (shown.failed) throw new Error("OPEN_FAILED");
    response.result.appearance = { theme: "dark", zoom: 1 };
  } catch (e) {
    response.result.appearanceError = String(e);
    response.failed = true;
  }
}

async function isNewFile(path: string) {
  try {
    await stat(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

export async function native(
  command: string,
  args: Arguments,
): Promise<NativeResponse> {
  const session = await connectVault();
  const { dir, invoke, status } = session;
  if (command === "status") return status;
  await verifyContract(command, session);
  await validatePaths(dir, args);
  if (command === "adapter") return invokeAdapter(session, args.code);

  const drawing = typeof args.path === "string" ? args.path : undefined;
  const preserve =
    command === "apply" &&
    drawing !== undefined &&
    (await plainDrawing(join(dir, drawing)));
  if (preserve) requireSupportedEA(status, "PLAIN_FORMAT_UNSUPPORTED");
  const fresh =
    command === "create" &&
    drawing !== undefined &&
    (await isNewFile(join(dir, drawing)));

  const file = "ea-request-" + randomUUID() + ".json";
  const path = join(dir, file);
  const payload = JSON.stringify({ ...args, apiVersion: 1 });
  if (Buffer.byteLength(payload) > INPUT_LIMIT)
    throw new Error("Request too large");
  const useFile = Object.keys(args).length > 0;
  if (useFile) await writeFile(path, payload, { flag: "wx", mode: 0o600 });
  try {
    const argv = [
      "obsidian-excalidraw-plugin:" + command,
      ...(useFile ? ["input=" + file] : []),
    ];

    const response = await sendRequest(
      invoke,
      argv,
      command,
      args.requestId,
      useFile,
    );
    if (!response.failed && preserve)
      await ensurePlainFormat(response, drawing, session);
    if (!response.failed && fresh) await showNewDrawing(response, drawing);
    return response;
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
    throw new Error(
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
