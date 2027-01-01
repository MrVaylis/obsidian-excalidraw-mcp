import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function pluginReport(release) {
  if (
    release.draft !== false ||
    release.prerelease !== false ||
    !/^v?\d+\.\d+\.\d+$/.test(release.tag_name ?? "")
  )
    throw Error("Expected a stable plugin release");
  const baseline = "2.30.2";
  const latest = release.tag_name.replace(/^v/, "");
  const changed = latest !== baseline;
  const action = changed
    ? "Repeat live acceptance and review the command schemas before upgrading."
    : "No plugin change detected.";
  return {
    changed,
    summary:
      "Stable Excalidraw " +
      latest +
      ". Tested baseline " +
      baseline +
      ". " +
      action,
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const { summary, changed } = pluginReport(JSON.parse(raw));
  console.log((changed ? "::warning::" : "") + summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
