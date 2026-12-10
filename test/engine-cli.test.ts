// A command engine (src/hub/engine-cli.ts) against the fake engine in test/fixtures/fake-engine.mjs,
// which keeps the CLI contract of docs/engine-protocol.md with the examples in engine-contract/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CliEngine, DECIDE_TOKEN, EngineError, PASSED_ENV, engineDataDir, lockMismatch, readLock, type EngineLock } from "../src/hub/engine-cli.ts";
import type { EngineEvent } from "../src/core/engine.ts";
import { tmp } from "./repo.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-engine.mjs", import.meta.url));
const INFO = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/engine-contract/engine-info.json", import.meta.url)), "utf8"));
const LOCK: EngineLock = { "pi-atrium": { version: INFO.version, commit: INFO.commit, protocol: 1 } };
const OWN_ENV = ["HOME", "PI_ATRIUM_DATA", "PI_ATRIUM_ADMIN", "PI_ATRIUM_MANAGER"];

/** An engine on the fake, its data in a fresh directory; `fake` is how the fake misbehaves. */
function engine(fake: object = {}, opts: { timeoutMs?: number; token?: string } = {}) {
  const dataDir = engineDataDir(tmp("atrium-engine-"), "pi-atrium", "office-1");
  const log: string[] = [];
  const e = new CliEngine({ name: "pi-atrium", run: { command: process.execPath, args: [FAKE], timeoutMs: opts.timeoutMs ?? 120_000 }, dataDir, token: opts.token, log: (l) => log.push(l), restartMs: 20 });
  const setFake = (f: object) => { writeFileSync(join(dataDir, "fake.json"), JSON.stringify(f)); };
  const calls = () => (existsSync(join(dataDir, "calls.jsonl")) ? readFileSync(join(dataDir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  mkdirSync(dataDir, { recursive: true });
  setFake(fake);
  return { e, dataDir, log, calls, setFake };
}
const rejects = (p: Promise<unknown>, kind: string, message: RegExp) => assert.rejects(p, (err: any) => err instanceof EngineError && err.kind === kind && message.test(err.message));

test("subcommands are read as protocol 1; nothing but info runs before the engine is enabled", async () => {
  const { e } = engine();
  await rejects(e.status(), "disabled", /pi-atrium cannot say what waits: it is not enabled/);
  assert.deepEqual(await e.enable(LOCK), { ok: true, info: INFO });
  assert.equal(e.enabled, true);
  assert.equal((await e.status()).eventsSeq, 42);
  assert.ok((await e.board({ project: "shop", all: true })).requirements.length > 0);
  assert.equal((await e.get("shop", "add-cart")).requirement.id, "add-cart");
  assert.equal((await e.dispatch("shop", "add a cart")).project, "shop");
  assert.equal((await e.report("shop", "add-cart", { kind: "gate", passed: true, command: "npm test" })).ok, true);
});

test("the engine runs without a shell, with only the environment it is given: no credential, no token", async () => {
  const secrets = { GH_TOKEN: "ghp_secret1", GITHUB_TOKEN: "ghs_secret2", ANTHROPIC_API_KEY: "sk-ant-secret3", AWS_SECRET_ACCESS_KEY: "aws-secret4", ATRIUM_LOGIN_PASSWORD: "pw-secret5" };
  Object.assign(process.env, secrets);
  try {
    const { e, dataDir, calls } = engine();
      await e.enable(LOCK);
    const odd = "a cart; touch pwned && echo $(whoami) `id` > out | cat";
    await e.dispatch("shop", odd);
    for (const call of calls()) {
      const keys = Object.keys(call.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING"); // macOS sets this one in every process itself
      for (const k of keys) assert.ok((PASSED_ENV as readonly string[]).includes(k) || OWN_ENV.includes(k), `${k} is not given to an engine`);
      const all = JSON.stringify(call);
      for (const v of [...Object.values(secrets), DECIDE_TOKEN]) assert.ok(!all.includes(v), "nothing secret reaches the engine");
      assert.equal(call.env.PI_ATRIUM_DATA, dataDir);
      assert.equal(call.env.HOME, dataDir, "its home is its data: it writes nothing to ~/.pi");
      assert.equal(call.env.PI_ATRIUM_ADMIN, "0");
      assert.equal(call.env.PI_ATRIUM_MANAGER, "0");
    }
    const dispatched = calls().at(-1);
    assert.deepEqual(dispatched.argv.slice(2), ["dispatch", "--project", "shop", "--text", odd], "the text is one argument, as it was given");
    assert.equal(dispatched.cwd, dataDir, "it runs in its own data");
    assert.ok(!existsSync(join(dataDir, "pwned")) && !existsSync(join(dataDir, "out")), "no shell ran it");
  } finally {
    for (const k of Object.keys(secrets)) delete process.env[k];
  }
  const source = readFileSync(fileURLToPath(new URL("../src/hub/engine-cli.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(source, /shell:\s*true|\bexec\(|execSync|process\.env\b(?!\[k\])/, "only execFile and spawn, and only the listed variables");
});

test("an answer without protocol 1, or with a stage kind not among the seven, is refused", async () => {
  for (const [fake, what] of [[{ protocol: 2 }, /protocol 2, atrium speaks 1/], [{ protocol: "1" }, /protocol "1"/], [{ stageKind: "deploy" }, /stage kind "deploy" is none of/]] as const) {
    const { e, setFake } = engine();
      await e.enable(LOCK);
    setFake(fake);
    await rejects(e.status(), "contract", new RegExp(`pi-atrium could not say what waits: its answer does not hold to protocol 1 \\(.*${what.source}`));
  }
  const { e, setFake } = engine();
  await e.enable(LOCK);
  setFake({ stageKind: "review" });
  await rejects(e.get("shop", "add-cart"), "contract", /stage kind "review"/);
});

test("a subcommand that fails is said in words: the engine's own error, a crash, a hang, a missing program", async () => {
  const { e, setFake } = engine();
  await e.enable(LOCK);
  await rejects(e.get("shop", "nope"), "not_found", /^pi-atrium could not show shop\/nope: it has no such requirement \(not_found: no requirement shop\/nope\)$/);
  setFake({ fail: { kind: "unsupported", message: "decide is not there yet" } });
  await rejects(e.decide("verify", "shop", "add-cart", { env: "staging" }), "unsupported", /could not verify shop\/add-cart: it cannot do that yet \(unsupported: decide is not there yet\)/);
  setFake({ fail: { kind: "weird", message: "something" } });
  await rejects(e.board(), "weird", /could not show its board: it failed \(weird: something\)/);
  setFake({ crash: true });
  await rejects(e.status(), "crashed", /could not say what waits: it stopped \(exit code 139\) without saying why; last it wrote: Segmentation fault \(pretend\)/);

  const slow = engine({ hang: true }, { timeoutMs: 500 });
  await rejects(slow.e.info(), "timeout", /could not say what it is: it did not answer within 1 s and was stopped/);

  const missing = new CliEngine({ name: "pi-atrium", run: { command: join(tmp(), "no-such-engine") }, dataDir: tmp(), log: () => {} });
  await rejects(missing.info(), "missing", /no-such-engine is not there/);
});

test("events: the command is followed, started again after it falls over, from the last seq: none twice, none missed", async () => {
  const { e, dataDir, log, calls, setFake } = engine();
  await e.enable(LOCK);
  const event = (n: number) => JSON.stringify({ type: "req.status", project: "shop", id: "add-cart", from: "implementing", to: "verifying", note: `step ${n}` });
  writeFileSync(join(dataDir, "events.jsonl"), [1, 2, 3, 4, 5, 6].map(event).join("\n") + "\n");
  // It falls over twice, after two events each time, and each time it comes back it sends three old ones again.
  setFake({ events: { dieAfter: 2, deaths: 2, replay: 3 } });
  const ctl = new AbortController();
  const got: EngineEvent[] = [];
  const reading = (async () => {
    for await (const ev of e.events(1, { signal: ctl.signal })) {
      got.push(ev);
      if (got.length === 5) appendFileSync(join(dataDir, "events.jsonl"), `${event(7)}\n${JSON.stringify({ protocol: 2, type: "req.status" })}\n${event(9)}\n`);
      if (ev.seq === 9) ctl.abort();
    }
  })();
  await Promise.race([reading, new Promise((_, no) => setTimeout(() => no(new Error(`stuck at ${got.map((g) => g.seq)}`)), 20_000))]);
  assert.deepEqual(got.map((g) => g.seq), [2, 3, 4, 5, 6, 7, 9], "after seq 1, each once, in order; the line that breaks the protocol (8) is left out");
  assert.equal(e.lastSeq, 9);
  assert.equal(log.filter((l) => /its events stopped \(exit 1: the engine fell over\); following on from seq/.test(l)).length, 2);
  assert.ok(log.some((l) => /an event line was left out: event: protocol 2, atrium speaks 1/.test(l)));
  assert.equal(readFileSync(join(dataDir, "deaths"), "utf8"), "2");
  const since = calls().filter((c) => c.argv[2] === "events").map((c) => c.argv.slice(3).join(" "));
  assert.deepEqual(since, ["--follow --since-seq 1", "--follow --since-seq 2", "--follow --since-seq 2"], "each start asks only for what came after the last event handed on");
});

test("an engine that is not the locked build is not enabled, and the user gets a card saying why", async () => {
  const cases: [object, EngineLock, RegExp][] = [
    [{ version: "0.8.0" }, LOCK, /pi-atrium is not the build engines.lock.json holds it to: version 0.8.0 \(locked: 0.7.0\)/],
    [{ commit: "0123456789abcdef0123" }, LOCK, /commit 0123456789ab \(locked: abe0efe5d076\)/],
    [{ commit: null }, LOCK, /names no commit, so it cannot be held to one/],
    [{}, {}, /pi-atrium is not in engines.lock.json/],
    [{ stageKind: "deploy" }, LOCK, /stage kind "deploy" is none of/],
    [{ protocol: 2 }, LOCK, /protocol 2, atrium speaks 1/],
  ];
  for (const [fake, lock, why] of cases) {
    const { e, log } = engine(fake);
    const r = await e.enable(lock, { office: "Shop", zh: true });
    assert.equal(r.ok, false, JSON.stringify(fake));
    if (r.ok) continue;
    assert.match(r.why, why);
    assert.equal(e.enabled, false);
    assert.deepEqual({ id: r.need.id, kind: r.need.kind, office: r.need.office, title: r.need.title }, { id: "engine:pi-atrium", kind: "setup", office: "Shop", title: "pi-atrium 沒有啟用" });
    assert.ok(r.need.text.includes(r.why), "the card says why");
    assert.match(r.need.text, /engines\.lock\.json/);
    assert.ok(log.some((l) => l.includes("is not enabled")));
    await rejects(e.status(), "disabled", /not enabled/);
  }
  assert.equal(lockMismatch("pi-atrium", INFO, LOCK), undefined);
  assert.deepEqual(readLock(join(tmp(), "engines.lock.json")), {}, "no lock file: nothing is locked, so nothing is enabled");
});

test("decide and answer carry the token on stdin only: never in argv, the environment or the log", async () => {
  const token = "tok-" + "9".repeat(60);
  const { e, log, calls } = engine({}, { token });
  await e.enable(LOCK);
  await e.status();
  assert.equal((await e.decide("approve", "shop", "add-cart", { reason: "looks right" })).ok, true);
  assert.equal((await e.answer("shop", "add-cart", "c-7", "yes")).ok, true);
  const hash = createHash("sha256").update(token).digest("hex");
  const byCommand = Object.fromEntries(calls().map((c) => [c.argv[2], c]));
  assert.equal(byCommand.decide.stdin, hash, "the fake got the token on its stdin");
  assert.equal(byCommand.answer.stdin, hash);
  assert.deepEqual(byCommand.decide.argv.slice(2), ["decide", "approve", "shop/add-cart", "--reason", "looks right"]);
  assert.equal(byCommand.status.stdin, null, "no other subcommand is given it");
  assert.equal(byCommand.engine.stdin, null);
  for (const c of calls()) {
    assert.ok(!JSON.stringify(c.argv).includes(token), "not in argv");
    assert.ok(!JSON.stringify(c.env).includes(token), "not in the environment");
  }
  assert.ok(log.length > 0 && log.every((l) => !l.includes(token)), "not in hub.log");

  // Without the token the fake refuses, as an engine must.
  const none = engine({}, { token: "" });
  await none.e.enable(LOCK);
  await rejects(none.e.decide("kill", "shop", "add-cart"), "unauthorized", /did not take the office's key/);
  assert.match(DECIDE_TOKEN, /^[0-9a-f]{64}$/, "the hub's own is new and random each time it starts");
});
