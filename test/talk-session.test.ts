// The conversation a colleague is in, known from their start: the hub chooses the id Claude Code is told
// (--session-id) and keeps it as Employee.session at once, where it used to wait for their first office
// tool to name it. The page that shows a person's whole conversation reads Claude Code's record by this id.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { claudeRecord, launchEnv, vendorArgs } from "../src/adapters/launch.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(opts: StartOptions) { this.started = opts; this.events.emit({ type: "status", status: "idle" }); }
  async prompt() { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function office(store = new Store(":memory:"), home = tmp("atrium-talk-home-")) {
  const adapters: Fake[] = [];
  const hub = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", claudeHome: home, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  return { hub, adapters, home, store, last: () => adapters.at(-1)!.started! };
}
/** The first two of what Claude Code is started with, for what the hub gave its adapter. */
const firstArgs = (opts: StartOptions) => vendorArgs("claude", join(tmp("atrium-talk-args-"), "c"), opts).slice(0, 2);
/** Until the hub has started `n` agents (a change of model stops the terminal first, then starts the next). */
async function started(adapters: Fake[], n: number) {
  for (const end = Date.now() + 5000; adapters.length < n || !adapters[n - 1].started;) {
    if (Date.now() > end) throw new Error(`the agent was not started again (${adapters.length} of ${n})`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("a new Claude Code colleague has their conversation's id before they use any office tool: the one Claude Code is started with", async () => {
  const { hub, last, store } = office();
  const e = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-p-") });
  const session = hub.snapshot().employees.find((x) => x.id === e.id)!.session!;
  assert.match(session, UUID);
  assert.equal(last().session, session);
  assert.equal(last().resume, undefined);
  assert.deepEqual(firstArgs(last()), ["--session-id", session]);
  // Kept, not only remembered: a hub started again knows it.
  assert.equal(store.listEmployees().find((x) => x.id === e.id)!.session, session);
  // Each their own.
  const other = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-p-") });
  assert.notEqual(hub.snapshot().employees.find((x) => x.id === other.id)!.session, session);
  // Their office tools naming the same conversation change nothing; another one (they began anew in their terminal) is taken.
  hub.heardSession(e.id, session);
  assert.equal(hub.snapshot().employees.find((x) => x.id === e.id)!.session, session);
  hub.heardSession(e.id, "0f0f0f0f-aaaa-4bbb-8ccc-121212121212");
  assert.equal(hub.snapshot().employees.find((x) => x.id === e.id)!.session, "0f0f0f0f-aaaa-4bbb-8ccc-121212121212");
});

test("started again, they go on in the same conversation (--resume, the same id); one never spoken in has no record to go on with and is begun under that id", async () => {
  const { hub, adapters, home, last } = office();
  const cwd = tmp("atrium-talk-p-"), e = await hub.hire({ platform: "claude", cwd });
  const session = hub.snapshot().employees.find((x) => x.id === e.id)!.session!, now = () => hub.snapshot().employees.find((x) => x.id === e.id)!;
  // Never spoken in: Claude Code has written no record, and --resume of it would fail. The same id, begun.
  assert.equal(claudeRecord(cwd, session, home), undefined);
  hub.setModel(e.id, "model-b");
  await started(adapters, 2);
  assert.deepEqual([last().resume, last().session, last().model], [undefined, session, "model-b"]);
  assert.deepEqual(firstArgs(last()), ["--session-id", session]);
  assert.equal(now().session, session);
  // Spoken in: its record is there (in the folder Claude Code keeps for where it was started), and it is gone on with.
  const record = join(home, ".claude", "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"), `${session}.jsonl`);
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, "{}\n");
  assert.equal(claudeRecord(cwd, session, home), record);
  hub.setModel(e.id, "model-c");
  await started(adapters, 3);
  assert.deepEqual([last().resume, last().session, last().model], [session, undefined, "model-c"]);
  assert.deepEqual(firstArgs(last()), ["--resume", session]);
  assert.equal(now().session, session);
});

test("a conversation its own office tools named is gone on with wherever its record lies; a record in another folder is found by its id", async () => {
  const { hub, adapters, home, last } = office();
  const cwd = tmp("atrium-talk-p-"), e = await hub.hire({ platform: "claude", cwd });
  const session = hub.snapshot().employees.find((x) => x.id === e.id)!.session!;
  hub.heardSession(e.id, session);
  hub.setModel(e.id, "model-b");
  await started(adapters, 2);
  assert.deepEqual([last().resume, last().session], [session, undefined]);
  // By its id, in whatever folder (the directory it was started in may be written another way there).
  const elsewhere = join(home, ".claude", "projects", "-some-other-way-to-write-it", "11111111-2222-4333-8444-555555555555.jsonl");
  mkdirSync(dirname(elsewhere), { recursive: true });
  writeFileSync(elsewhere, "{}\n");
  assert.equal(claudeRecord(cwd, "11111111-2222-4333-8444-555555555555", home), elsewhere);
  // Nothing that is not an id is looked for, and a folder of that name is no record.
  for (const bad of ["../../x", "a/b", "", "short", "x".repeat(90)]) assert.equal(claudeRecord(cwd, bad, home), undefined, bad);
  mkdirSync(join(home, ".claude", "projects", "-d", "22222222-2222-4333-8444-555555555555.jsonl"), { recursive: true });
  assert.equal(claudeRecord(cwd, "22222222-2222-4333-8444-555555555555", home), undefined);
  assert.equal(claudeRecord(cwd, session, tmp("atrium-talk-nohome-")), undefined);
});

test("the hub started again: everyone keeps the conversation they had (their terminal may still be in it), and is started as before", async () => {
  const dir = tmp("atrium-talk-store-"), file = join(dir, "a.sqlite"), home = tmp("atrium-talk-home-");
  const one = office(new Store(file), home);
  const e = await one.hub.hire({ platform: "claude", cwd: tmp("atrium-talk-p-") });
  const session = one.hub.snapshot().employees.find((x) => x.id === e.id)!.session!;
  one.store.close();
  const two = office(new Store(file), home);
  await two.hub.restore();
  assert.equal(two.hub.snapshot().employees.find((x) => x.id === e.id)!.session, session);
  assert.deepEqual([two.last().resume, two.last().session], [undefined, undefined], "no new id is chosen for who has one");
  // And changing their model after that goes on with it (here: never spoken in, so begun under the same id).
  two.hub.setModel(e.id, "model-b");
  await started(two.adapters, 2);
  assert.deepEqual([two.last().resume ?? two.last().session, two.hub.snapshot().employees.find((x) => x.id === e.id)!.session], [session, session]);
  two.store.close();
  // One kept from before the hub chose ids, whose tools have not named a conversation yet: none is made up for them
  // (their terminal may be alive in one the hub cannot know); their tools name it, as before.
  const old = new Store(join(tmp("atrium-talk-store-"), "a.sqlite"));
  old.saveEmployee({ id: "old-1", name: "Olde", platform: "claude", role: "worker", gender: "female", seed: "s", cwd: tmp("atrium-talk-p-"), status: "idle", createdAt: 1 } as any);
  const three = office(old, home);
  await three.hub.restore();
  assert.deepEqual([three.last().session, three.last().resume, three.hub.snapshot().employees.find((x) => x.id === "old-1")!.session], [undefined, undefined, undefined]);
  three.hub.heardSession("old-1", "44444444-2222-4333-8444-555555555555");
  assert.equal(three.hub.snapshot().employees.find((x) => x.id === "old-1")!.session, "44444444-2222-4333-8444-555555555555");
  old.close();
});

// What each platform's CLI was started with before this change, for the same options: a hash of the
// arguments and the environment, with what differs from run to run (the temporary folder, a new id, where
// node and this repository are) written the same way every time. Taken from the code before the change.
const BEFORE: Record<string, string> = {
  "codex worker new": "0be078d0d718e506", "codex worker resume": "ffdae83f832dcd5c", "codex manager new": "6f7739ed9de33afe", "codex manager resume": "613dcbedb0e50aa5",
  "pi worker new": "2167958ccafd32ed", "pi worker resume": "2167958ccafd32ed", "pi manager new": "f4e725cf1be84cc7", "pi manager resume": "f4e725cf1be84cc7",
  "agy worker new": "f67f65a4e2ccdc14", "agy worker resume": "45595ecde6d87004", "agy manager new": "306e0cde80a9329b", "agy manager resume": "e8912834a4339dae",
  "claude worker new": "405605496c999950", "claude worker resume": "69eebe803c9f774a", "claude manager new": "ce818340960fc0dc", "claude manager resume": "ace27f2297ce0bc9",
};
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
function launched(platform: Platform, role: "worker" | "manager", more: Partial<StartOptions>) {
  const root = tmp("base-"), dir = join(root, platform);
  const opts: StartOptions = { cwd: join(root, "proj"), model: "m-1", readOnly: role === "manager", office: { script: "/x/office-mcp.ts", hubUrl: "http://x", agentId: "abc", role, key: "k" }, ...more };
  const line = JSON.stringify([vendorArgs(platform, dir, opts), launchEnv(platform, dir, opts)]);
  const same = line.split(root).join("<root>").replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, "<new>").split(process.execPath).join("<node>").split(REPO).join("<repo>");
  return { line, hash: createHash("sha256").update(same).digest("hex").slice(0, 16) };
}

test("Codex, Pi and Antigravity are started with what they were started with before, to the letter; so is Claude Code but for where its id comes from", async () => {
  const RESUME = "11111111-2222-4333-8444-555555555555", CHOSEN = "99999999-8888-4777-8666-555555555555";
  for (const platform of ["codex", "pi", "agy", "claude"] as const) for (const role of ["worker", "manager"] as const) {
    assert.equal(launched(platform, role, {}).hash, BEFORE[`${platform} ${role} new`], `${platform} ${role}, a new conversation`);
    assert.equal(launched(platform, role, { resume: RESUME }).hash, BEFORE[`${platform} ${role} resume`], `${platform} ${role}, gone on with`);
    // An id chosen by the hub is Claude Code's alone: the others are started as if none were given, and one gone on with keeps its own.
    const chosen = launched(platform, role, { session: CHOSEN });
    assert.equal(chosen.line.includes(CHOSEN), platform === "claude", `${platform} ${role}`);
    if (platform !== "claude") assert.equal(chosen.hash, BEFORE[`${platform} ${role} new`], `${platform} ${role}, an id chosen`);
    assert.equal(launched(platform, role, { resume: RESUME, session: CHOSEN }).line.includes(CHOSEN), false, `${platform} ${role}: gone on with, the chosen id is not used`);
  }
  // Claude Code with a chosen id: the very arguments of a new conversation, with that id in the place of the made-up one.
  // (CHOSEN has the shape of an id, so the hash writes it as it writes a made-up one.)
  for (const role of ["worker", "manager"] as const) {
    const chosen = launched("claude", role, { session: CHOSEN });
    assert.equal(chosen.hash, BEFORE[`claude ${role} new`], role);
    assert.deepEqual(JSON.parse(chosen.line)[0].slice(0, 2), ["--session-id", CHOSEN]);
  }
  // The hub chooses none for them, and keeps none until their own tools name one, as before.
  const { hub, adapters } = office();
  for (const platform of ["codex", "pi", "agy"] as const) {
    const e = await hub.hire({ platform, cwd: tmp("atrium-talk-p-") });
    assert.deepEqual([adapters.at(-1)!.started!.session, adapters.at(-1)!.started!.resume, hub.snapshot().employees.find((x) => x.id === e.id)!.session], [undefined, undefined, undefined], platform);
  }
});

test("what the page is told of a colleague has the fields it had: the id is the one field that was there once their tools had named it", async () => {
  const { hub } = office();
  const claude = await hub.hire({ platform: "claude", cwd: tmp("atrium-talk-p-") }), codex = await hub.hire({ platform: "codex", cwd: tmp("atrium-talk-p-") });
  const of = (id: string) => hub.snapshot().employees.find((x) => x.id === id)!;
  const fields = (e: object) => Object.entries(e).filter(([, v]) => v !== undefined).map(([k]) => k).sort();
  assert.deepEqual(fields(of(claude.id)), [...fields(of(codex.id)), "session"].sort(), "nothing but the id, sooner");
  hub.heardSession(codex.id, "33333333-2222-4333-8444-555555555555"); // as it was before, for every platform: named by its tools
  assert.deepEqual(fields(of(claude.id)), fields(of(codex.id)));
});
