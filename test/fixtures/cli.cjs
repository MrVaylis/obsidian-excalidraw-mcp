const { readFileSync, writeFileSync } = require("node:fs");
const { basename, join } = require("node:path");

// Сценарий задаётся именем копии в одноразовом хранилище.
const mode = basename(__filename, ".cjs");
const [vault, selector, input] = process.argv.slice(2);
const command = selector.split(":")[1];
const envelope = {
  apiVersion: 1,
  command,
  ok: true,
  status: "completed",
  mutation: "not-applied",
  persistence: "not-applicable",
};

function respond(payload) {
  console.log(JSON.stringify({ ...envelope, ...payload }));
}

function describe() {
  if (mode === "missing") return console.log("no such command");
  const { action } = JSON.parse(input.slice("json=".length));
  const jsonSchema =
    mode === "drift"
      ? { required: ["new"] }
      : require(join(process.cwd(), "test", "schemas", action + ".json"));
  respond({ data: { command: action, jsonSchema, inputLimitBytes: 2097152 } });
}

function execute() {
  if (mode !== "fake-cli") {
    writeFileSync(join(__dirname, "mutated"), "yes");
    return;
  }
  const args = input
    ? JSON.parse(
        readFileSync(join(__dirname, input.slice("input=".length)), "utf8"),
      )
    : {};
  if (vault !== "vault=Test vault" || (input && args.apiVersion !== 1))
    process.exit(2);

  const stale = args.expectedRevision === "old";
  respond({
    ok: !stale,
    status: stale ? "failed" : "completed",
    mutation: stale ? "not-applied" : "applied",
    persistence: "saved",
    requestId: args.requestId,
    error: stale ? { code: "STALE_REVISION" } : undefined,
    data: { ...args, viewId: "test" },
  });
}

if (selector === "vault") {
  console.log(mode === "wrong" ? __dirname + "-wrong" : __dirname);
} else if (selector === "eval" && mode === "fake-cli") {
  console.log("=> verified");
} else if (command === "status") {
  if (mode === "old") console.log("unknown command");
  else
    respond({
      data: {
        apiVersion: 1,
        vault: basename(__dirname),
        ready: true,
        converter: true,
        nativeCLI: true,
        version: "2.30.2",
      },
    });
} else if (command === "schema") {
  describe();
} else {
  execute();
}
