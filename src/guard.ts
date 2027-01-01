import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { resolve, join } from "node:path";

import { z } from "zod";

const reservedDevice = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i;
const invalidCharacters = /[\\:*?"<>|\x00-\x1f]/;

function validSegment(segment: string) {
  return (
    segment.length > 0 &&
    segment.trim() === segment &&
    !segment.startsWith(".") &&
    !segment.endsWith(".") &&
    !reservedDevice.test(segment)
  );
}

export const relative = z
  .string()
  .max(512)
  .refine(
    (path) =>
      !invalidCharacters.test(path) && path.split("/").every(validSegment),
  );

export async function safePath(root: string, input: string) {
  let path = resolve(root);
  if ((await realpath(path)) !== path) throw new Error("Noncanonical vault");
  for (const segment of relative.parse(input).split("/")) {
    path = join(path, segment);
    const info = await lstat(path).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (
      info &&
      (info.isSymbolicLink() ||
        (await realpath(path)) !== path ||
        (info.nlink > 1 && info.isFile()))
    )
      throw new Error("Unsafe path alias");
  }
  return path;
}

export function digest(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export const contracts: Record<string, string> = {
  apply: "ef2f3b92cd3f5226f33d48ce47df8f1aa753c8a2643f96891a1f267c997c1a92",
  export: "98fb3d7408b21db2d639aa6adff30991a8ca1d96fbd73fcd6b5b48f6d61b8d9a",
  create: "c34a7b52492a9e094a45be3acf173fbdc6726d419a026abfbe502d7c7f99dcd8",
  open: "1b75f746eddb2444c355e3500c63caf1669941727bfecf924dbf92b7fbe76119",
};
