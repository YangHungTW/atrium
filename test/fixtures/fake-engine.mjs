#!/usr/bin/env node
// A fake engine for test/engine-cli.test.ts: it keeps the CLI contract of docs/engine-protocol.md
// and answers every subcommand with the examples in ./engine-contract/. All it knows comes from
// its data directory (PI_ATRIUM_DATA), the one thing atrium tells it:
//   fake.json     how to misbehave: { fail: { kind, message }, crash, hang, protocol, stageKind,
//                 version, commit, events: { dieAfter, deaths, replay } }
//   events.jsonl  the events it has, one per line (it adds protocol and seq)
//   calls.jsonl   what it is asked, written by it: argv, cwd, env, and a hash of what came on stdin
import { appendFileSync, existsSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Written straight to the descriptors: on macOS a pipe is written later, and a process.exit would lose it.
const DIR = fileURLToPath(new URL("./engine-contract/", import.meta.url));
const data = process.env.PI_ATRIUM_DATA;
if (!data) {
  writeSync(2, JSON.stringify({ protocol: 1, error: { kind: "invalid", message: "PI_ATRIUM_DATA is not set" } }));
  process.exit(2);
}
const read = (name) => (existsSync(join(data, name)) ? readFileSync(join(data, name), "utf8") : "");
const fake = JSON.parse(read("fake.json") || "{}");
const example = (name) => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8"));
const args = process.argv.slice(2);

const stdin = await new Promise((resolve) => {
  if (process.stdin.isTTY) return resolve("");
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { text += d; });
  process.stdin.on("end", () => resolve(text));
  process.stdin.on("error", () => resolve(text));
});
const token = stdin.trim();
appendFileSync(join(data, "calls.jsonl"), `${JSON.stringify({ argv: process.argv, cwd: process.cwd(), env: process.env, stdin: token ? createHash("sha256").update(token).digest("hex") : null })}\n`);

const fail = (kind, message, code = 2) => {
  writeSync(2, `${JSON.stringify({ protocol: 1, error: { kind, message } })}\n`);
  process.exit(code);
};
const print = (value) => {
  if (fake.protocol !== undefined) value.protocol = fake.protocol;
  if (fake.stageKind) for (const r of [value.requirement, ...(value.requirements ?? [])]) if (r?.stages?.[0]) r.stages[0].kind = fake.stageKind;
  writeSync(1, `${JSON.stringify(value)}\n`);
};

if (fake.hang) await new Promise(() => setTimeout(() => {}, 1e9));
if (fake.crash) { writeSync(2, "Segmentation fault (pretend)\n"); process.exit(139); }
if (fake.fail) fail(fake.fail.kind, fake.fail.message);

const [sub, ...rest] = args;
const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };

if (sub === "engine" && rest[0] === "info") {
  const info = example("engine-info");
  if (fake.version) info.version = fake.version;
  if (fake.commit !== undefined) info.commit = fake.commit;
  if (fake.stageKind) info.stageKinds = [...info.stageKinds, fake.stageKind];
  print(info);
} else if (sub === "status") print(example("status"));
else if (sub === "board") print(example("board"));
else if (sub === "req" && rest[0] === "get") {
  if (rest[1] !== "shop/add-cart") fail("not_found", `no requirement ${rest[1]}`);
  print(example("req-get"));
} else if (sub === "dispatch") print({ ...example("dispatch"), project: flag("--project") });
else if (sub === "decide" || sub === "answer") {
  // Only atrium's key decides: it comes on stdin, and the engine keeps no more than its hash.
  if (!token) fail("unauthorized", "no token on stdin");
  print(example(sub === "decide" ? "decide" : "answer"));
} else if (sub === "report") print(example("report"));
else if (sub === "events") {
  const since = Number(flag("--since-seq") ?? 0);
  const ev = fake.events ?? {};
  const deathsFile = join(data, "deaths");
  const died = Number(read("deaths") || 0);
  let sent = 0, next = 0;
  // An engine that sends some events again after a restart (replay) is one atrium must not repeat.
  const from = Math.max(0, since - (ev.replay ?? 0));
  const tick = () => {
    const lines = read("events.jsonl").split("\n").filter(Boolean).map((l, i) => ({ protocol: 1, seq: i + 1, ts: "2026-12-07T15:04:05.000Z", ...JSON.parse(l) }));
    for (; next < lines.length; next++) {
      const e = lines[next];
      if (e.seq <= from) continue;
      writeSync(1, `${JSON.stringify(e)}\n`);
      sent++;
      if (ev.dieAfter && sent >= ev.dieAfter && died < (ev.deaths ?? 1)) {
        writeFileSync(deathsFile, String(died + 1));
        writeSync(2, "the engine fell over\n");
        process.exit(1);
      }
    }
  };
  tick();
  if (rest.includes("--follow")) setInterval(tick, 20);
} else fail("unsupported", `no subcommand ${args.join(" ")}`);
