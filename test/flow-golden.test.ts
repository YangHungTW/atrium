// The flow as it is today, locked down: each scenario runs a real Hub with stand-in agents on a
// throwaway repository, and what the plan went through (plan, items, verify, gate, pull request,
// the plan's history) is compared with test/fixtures/flow-golden/<scenario>.json. Those files are
// the reference for the shared flow core that will replace the rules in hub.ts: the same commands
// must give the same sequence. UPDATE_GOLDEN=1 writes the files from what the hub does now.
// The format is described in docs/flow-golden.md.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { commitAll, git, headOf, tryGit, type GitResult } from "../src/hub/git.ts";
import type { AgentAdapter, AgentEvent, Decision, Employee, Plan, PlanItem, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/flow-golden/", import.meta.url));
// A scenario runs about a hundred git commands. Each goes to git itself, not through a stand-in that
// looks for it first: on macOS /usr/bin/git asks xcrun every time, which takes most of a second
// while the whole suite runs at once. The same git, found once.
const GIT_HOME = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
if (existsSync(join(GIT_HOME, "git"))) process.env.PATH = `${GIT_HOME}${delimiter}${process.env.PATH ?? ""}`;
const UPDATE = process.env.UPDATE_GOLDEN === "1";
/** The hub's clock while a scenario runs: frozen, and moved on by STEP_MS at each step of the test. */
const EPOCH = Date.UTC(2026, 0, 1);
const STEP_MS = 10_000;

/** An agent that does what the test says: it only starts, takes a prompt, and ends its turn. */
class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_opts: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer(_id: string, _d: Decision) {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

/** Wait for `ok`, on the real clock (Date is frozen here), and never for ever. */
// A minute: with other test runs going at once, starting a program here can take seconds (macOS checks
// every program that is not its own as it starts), and many seconds when many start together.
async function until(ok: () => boolean, what: string, ms = 60_000): Promise<void> {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`timed out waiting: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ---- what is recorded ----------------------------------------------------------------------
// One row per change, in the order the hub made them, with nothing that differs between runs:
// no time, no generated id (the plan is "plan", items keep the ids the plan gave them, people
// their names), no path, no commit.

type Row = Record<string, unknown>;

/** Everything of a plan that the sequence follows, flattened to one value per key. */
function stateOf(p: Plan): Map<string, unknown> {
  const s = new Map<string, unknown>([
    ["plan", p.status],
    ["gate", p.gateRun?.status ?? null],
    ["pr.state", p.pr?.state ?? null],
    ["pr.checks", p.pr?.checks ?? null],
    ["pr.review", p.pr?.review ?? null],
    ["pr.fixes", p.pr?.fixes ?? null],
    ["pr.stuck", p.pr ? Boolean(p.pr.stuck) : null],
    ["landed", Boolean(p.landed?.at)],
  ]);
  for (const i of p.items) {
    s.set(`item ${i.id}`, i.status);
    s.set(`verify ${i.id}`, i.verifyRun?.status ?? null);
    s.set(`verifyReworks ${i.id}`, i.verifyReworks ?? 0);
    s.set(`reworks ${i.id}`, i.reworks ?? 0);
    if (i.kind === "check") s.set(`checkReworks ${i.id}`, i.checkReworks ?? 0);
    s.set(`conflicts ${i.id}`, i.conflicts?.length ? [...i.conflicts] : null);
  }
  return s;
}

/** What a changed key says, with the result that goes with it. */
function rowOf(p: Plan, key: string, from: unknown, to: unknown): Row {
  const [on, id] = key.split(" ");
  const item = id ? p.items.find((i) => i.id === id)! : undefined;
  const row: Row = { on, ...(id ? { item: id } : {}), from, to };
  if (on === "verify" && (to === "passed" || to === "failed")) row.exit = item!.verifyRun!.exitCode;
  if (on === "gate" && (to === "passed" || to === "failed")) row.exits = p.gateRun!.results.map((r) => r.exitCode);
  if (on === "item" && item!.kind === "check" && (to === "done" || to === "failed")) row.verdict = /^\W*(pass|fail)/i.exec(item!.summary ?? "")?.[1].toUpperCase() ?? null;
  return row;
}

/** Follows the one plan of a scenario through the hub's events and the test's own steps. */
class Recorder {
  rows: Row[] = [];
  plan?: Plan;
  #seen = new Map<string, unknown>();
  #history = 0;
  #clock = EPOCH;
  #t: TestContext;
  constructor(hub: Hub, t: TestContext) {
    this.#t = t;
    hub.on((e) => {
      if (e.type === "plan") this.plan ??= e.plan;
      if (e.type === "plan" || e.type === "task") this.look();
    });
  }
  /** Write down what changed since the last look. */
  look(): void {
    const p = this.plan;
    if (!p) return;
    for (const [key, value] of stateOf(p)) {
      const was = this.#seen.has(key) ? this.#seen.get(key) : null;
      if (JSON.stringify(was) !== JSON.stringify(value)) this.rows.push(rowOf(p, key, was, value));
      this.#seen.set(key, value);
    }
    for (const h of (p.history ?? []).slice(this.#history)) this.rows.push({ on: "history", what: h.what, ...(h.item ? { item: h.item } : {}) });
    this.#history = p.history?.length ?? 0;
  }
  /** A command of the test (the user, the manager, a worker, GitHub): the clock moves on, then it is written down. */
  step(row: Row): void {
    this.look();
    this.#clock += STEP_MS;
    this.#t.mock.timers.setTime(this.#clock);
    this.rows.push(row);
  }
}

// ---- the office a scenario runs in -----------------------------------------------------------

/** One project, a manager (Nadia) and two workers: Mika (Claude Code) and Jun (Codex). */
async function office(t: TestContext, opts: { autoApprove?: boolean } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: EPOCH });
  const root = makeRepo();
  const adapters = new Map<string, FakeAdapter>();
  let last: FakeAdapter | undefined;
  const github = { view: { state: "OPEN", mergeable: "MERGEABLE", reviewDecision: "", statusCheckRollup: [] as any[] } };
  const gh = (args: string[]): GitResult => {
    const ok = (out: string) => ({ ok: true, out, err: "" });
    if (args[0] === "pr" && args[1] === "create") return ok("https://github.com/me/demo/pull/7");
    if (args[0] === "pr" && args[1] === "view") return ok(JSON.stringify(github.view));
    if (args[0] === "pr" && args[1] === "merge") { github.view = { ...github.view, state: "MERGED" }; return ok(""); }
    return { ok: false, out: "", err: "unexpected gh call" };
  };
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", worktreeRoot: tmp("atrium-golden-wt-"), gh,
    createAdapter: (p) => (last = new FakeAdapter(p)),
  });
  hub.updateSettings({ autoApprove: Boolean(opts.autoApprove) });
  const rec = new Recorder(hub, t);
  const hire = async (name: string, platform: Platform, role?: "manager") => {
    const e = await hub.hire({ platform, cwd: root, name, ...(role ? { role } : {}) });
    adapters.set(e.id, last!);
    return e;
  };
  const nadia = await hire("Nadia", "claude", "manager");
  const mika = await hire("Mika", "claude");
  const jun = await hire("Jun", "codex");
  const plan = () => rec.plan!;
  const item = (id: string): PlanItem => plan().items.find((i) => i.id === id)!;

  const submit = (title: string, items: unknown[], gate?: string) => {
    rec.step({ do: "submit_plan", by: "Nadia", items: items.map((i: any) => i.id), gate: Boolean(gate) });
    const said = hub.submitPlan(nadia.id, title, items, gate);
    assert.ok(rec.plan, `the plan was refused: ${said}`);
    return said;
  };
  const approve = () => { rec.step({ do: "approve_plan", by: "user" }); hub.resolvePlan(plan().id, true); };
  /** A worker's turn on an item: it waits until the item is theirs, writes `files` in its worktree, reports and ends the turn. */
  const turn = async (who: Employee, id: string, opts: { files?: Record<string, string>; verdict?: "pass" | "fail" } = {}) => {
    // Running, and not still being proved from the turn before.
    await until(() => item(id).status === "running" && item(id).verifyRun?.status !== "running" && who.currentTaskId === item(id).taskId, `${who.name} works on ${id}`);
    rec.step({ do: "report_done", by: who.name, item: id, ...(opts.files ? { writes: Object.keys(opts.files) } : {}), ...(opts.verdict ? { verdict: opts.verdict } : {}) });
    for (const [f, text] of Object.entries(opts.files ?? {})) writeFileSync(join(who.worktree!, f), text);
    hub.reportDone(who.id, opts.verdict === "fail" ? "the title is missing" : "done", opts.verdict);
    adapters.get(who.id)!.finish();
  };
  const settle = async (ok: (p: Plan) => boolean, what: string) => { await until(() => ok(plan()), what); rec.look(); };
  return { hub, root, rec, nadia, mika, jun, plan, item, submit, approve, turn, settle, github };
}

type Office = Awaited<ReturnType<typeof office>>;
const work = (id: string, to: string, extra: object = {}) => ({ id, to, title: `Work ${id}`, body: `Do ${id}`, accept: [`${id} is done`], ...extra });
const check = (id: string, to: string, dependsOn: string[]) => ({ id, to, title: `Check ${id}`, body: "Check the work", check: true, depends_on: dependsOn });

// ---- the scenarios ---------------------------------------------------------------------------

const SCENARIOS: { name: string; run: (o: Office) => Promise<void>; autoApprove?: boolean }[] = [
  {
    name: "a-happy",
    autoApprove: true,
    async run(o) {
      o.submit("Happy", [work("w1", "Mika", { verify: "test -f A.md" }), work("w2", "Mika", { verify: "test -f B.md", depends_on: ["w1"] }), check("c1", "Jun", ["w2"])], "test -f A.md && test -f B.md");
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      await o.turn(o.mika, "w2", { files: { "B.md": "b\n" } });
      await o.turn(o.jun, "c1", { verdict: "pass" });
      await o.settle((p) => p.status === "done", "the gate passes");
      o.rec.step({ do: "land", by: "user" });
      o.hub.landPlan(o.plan().id);
      o.rec.look();
    },
  },
  {
    name: "b-verify-retry",
    async run(o) {
      o.submit("Verify once more", [work("w1", "Mika", { verify: "test -f A.md" })]);
      o.approve();
      await o.turn(o.mika, "w1");
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      await o.settle((p) => p.status === "done", "the plan is done");
    },
  },
  {
    name: "c-verify-fails",
    async run(o) {
      o.submit("Verify fails", [work("w1", "Mika", { verify: "test -f A.md" }), work("w2", "Mika", { depends_on: ["w1"] })]);
      o.approve();
      await o.turn(o.mika, "w1");
      await o.turn(o.mika, "w1");
      await o.settle((p) => p.status === "blocked", "the plan is stuck");
    },
  },
  {
    name: "d-conflict",
    async run(o) {
      o.submit("Two titles", [work("w1", "Mika"), work("w2", "Jun")]);
      o.approve();
      await o.turn(o.mika, "w1", { files: { "README.md": "# Demo by Mika\n" } });
      await o.turn(o.jun, "w2", { files: { "README.md": "# Demo by Jun\n" } });
      await o.turn(o.jun, "w2", { files: { "README.md": "# Demo by Mika and Jun\n" } });
      await o.settle((p) => p.status === "done", "the plan is done");
      assert.equal(git(o.root, ["show", `${o.plan().branch}:README.md`]), "# Demo by Mika and Jun");
    },
  },
  {
    name: "e-check-retry",
    async run(o) {
      o.submit("Check again", [work("w1", "Mika"), check("c1", "Jun", ["w1"])]);
      o.approve();
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      // The first FAIL sends w1 back to Mika by itself; the second is the manager's.
      await o.turn(o.jun, "c1", { verdict: "fail" });
      await o.turn(o.mika, "w1", { files: { "A.md": "a again\n" } });
      await o.turn(o.jun, "c1", { verdict: "fail" });
      await o.settle((p) => p.status === "blocked", "the plan is stuck");
      o.rec.step({ do: "retry_item", by: "Nadia", item: "c1" });
      assert.match(o.hub.retryItem(o.nadia.id, o.plan().id, "c1", "look again"), /back in the plan/);
      await o.turn(o.jun, "c1", { verdict: "pass" });
      await o.settle((p) => p.status === "done", "the plan is done");
    },
  },
  {
    name: "f-gate-retry",
    async run(o) {
      const marker = join(tmp("atrium-golden-gate-"), "ok");
      o.submit("Gate again", [work("w1", "Mika")], `test -f ${marker}`);
      o.approve();
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      await o.settle((p) => p.status === "blocked", "the gate fails");
      writeFileSync(marker, "");
      o.rec.step({ do: "retry_item", by: "Nadia", item: "gate" });
      assert.match(o.hub.retryItem(o.nadia.id, o.plan().id, "gate"), /The gate is running again/);
      await o.settle((p) => p.status === "done", "the gate passes");
    },
  },
  {
    name: "g-revise",
    async run(o) {
      o.submit("Send back", [work("w1", "Mika", { verify: "test -f A.md" }), check("c1", "Jun", ["w1"])], "test -f A.md");
      o.approve();
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      await o.turn(o.jun, "c1", { verdict: "pass" });
      await o.settle((p) => p.status === "done", "the plan is done");
      o.rec.step({ do: "revise", by: "user", item: "w1" });
      o.hub.reviseItem(o.plan().id, "w1", "Say more in A.md");
      await o.turn(o.mika, "w1", { files: { "A.md": "a, and more\n" } });
      await o.turn(o.jun, "c1", { verdict: "pass" });
      await o.settle((p) => p.status === "done", "the plan is done again");
    },
  },
  {
    name: "h-cancel",
    async run(o) {
      o.submit("Stop it", [work("w1", "Mika"), work("w2", "Mika"), work("w3", "Jun", { depends_on: ["w1"] })]);
      o.approve();
      await until(() => o.item("w1").status === "running", "Mika works on w1");
      o.rec.step({ do: "cancel_plan", by: "Nadia" });
      assert.match(o.hub.cancelPlanByManager(o.nadia.id, o.plan().id), /cancelled/);
      await o.turn(o.mika, "w1", { files: { "A.md": "a\n" } });
      await o.settle(() => o.item("w1").status === "done", "the running item finishes");
    },
  },
  {
    name: "i-land-conflict",
    async run(o) {
      o.submit("Readme", [work("w1", "Mika")]);
      o.approve();
      await o.turn(o.mika, "w1", { files: { "README.md": "# Demo by Mika\n" } });
      await o.settle((p) => p.status === "done", "the plan is done");
      // The checkout moves on the same line meanwhile.
      writeFileSync(join(o.root, "README.md"), "# Demo, renamed\n");
      commitAll(o.root, "the checkout moves");
      const checkout = () => [headOf(o.root), git(o.root, ["status", "--porcelain"]), tryGit(o.root, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]).ok];
      const before = checkout();
      o.rec.step({ do: "land", by: "user" });
      let said = "";
      assert.throws(() => o.hub.landPlan(o.plan().id), (e: Error) => { said = e.message; return true; });
      o.rec.look();
      o.rec.rows.push({ on: "land", result: "refused", files: /in (.+)\. Nothing was changed\./.exec(said)?.[1].split(", ") ?? null, checkoutUnchanged: JSON.stringify(checkout()) === JSON.stringify(before) });
    },
  },
  {
    name: "j-pull-request",
    async run(o) {
      const bare = tmp("atrium-golden-origin-");
      git(bare, ["init", "-q", "--bare"]);
      git(o.root, ["remote", "add", "origin", bare]);
      git(o.root, ["push", "-q", "-u", "origin", "main"]);
      o.submit("Notes", [work("w1", "Mika", { verify: "test -f NOTES.md" })]);
      o.approve();
      await o.turn(o.mika, "w1", { files: { "NOTES.md": "notes\n" } });
      await o.settle((p) => p.status === "done", "the plan is done");
      o.rec.step({ do: "open_pr", by: "user" });
      o.hub.openPr(o.plan().id);
      let now = EPOCH;
      const look = (row: Row) => { o.rec.step({ do: "follow_pr", ...row }); o.hub.followPrs((now += 3_600_000)); o.rec.look(); };
      o.github.view.statusCheckRollup = [{ name: "test", status: "COMPLETED", conclusion: "FAILURE" }];
      look({ checks: "failing" });
      const pushed = git(bare, ["rev-parse", o.plan().branch!]);
      await o.turn(o.mika, "w1", { files: { "NOTES.md": "notes, fixed\n" } });
      await o.settle((p) => p.status === "done", "the fix is done");
      assert.notEqual(git(bare, ["rev-parse", o.plan().branch!]), pushed, "the office pushed the fix");
      o.github.view.statusCheckRollup = [{ name: "test", status: "COMPLETED", conclusion: "SUCCESS" }];
      o.github.view.reviewDecision = "APPROVED";
      look({ checks: "passing", review: "approved" });
      o.rec.step({ do: "merge_pr", by: "user" });
      o.hub.mergePr(o.plan().id);
      o.rec.look();
    },
  },
];

// ---- the comparison --------------------------------------------------------------------------

/** One row per line, so that a change in the sequence reads as a change of one line. */
function serialize(golden: { scenario: string; sequence: Row[] }): string {
  return `{\n  "scenario": ${JSON.stringify(golden.scenario)},\n  "sequence": [\n${golden.sequence.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]\n}\n`;
}

for (const s of SCENARIOS) {
  test(`flow golden: ${s.name}`, { timeout: 240_000 }, async (t) => {
    const o = await office(t, { autoApprove: s.autoApprove });
    await s.run(o);
    o.rec.look();
    const golden = JSON.parse(JSON.stringify({ scenario: s.name, sequence: o.rec.rows }));
    const file = join(FIXTURES, `${s.name}.json`);
    if (UPDATE) {
      mkdirSync(FIXTURES, { recursive: true });
      writeFileSync(file, serialize(golden));
      return;
    }
    assert.ok(existsSync(file), `no fixture ${file}: write it with UPDATE_GOLDEN=1`);
    assert.deepEqual(golden, JSON.parse(readFileSync(file, "utf8")), `the flow of ${s.name} is not what test/fixtures/flow-golden/${s.name}.json says; if the change is meant, write it again with UPDATE_GOLDEN=1`);
  });
}

test("flow golden: the fixtures hold nothing that differs between runs or computers", { skip: UPDATE }, () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".json")).sort();
  assert.deepEqual(files, SCENARIOS.map((s) => `${s.name}.json`).sort());
  for (const f of files) {
    const text = readFileSync(join(FIXTURES, f), "utf8");
    assert.doesNotMatch(text, /\b\d{10,}\b/, `${f}: a timestamp`);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-|\b[0-9a-f]{40}\b/, `${f}: a generated id or a commit`);
    assert.doesNotMatch(text, /\/(Users|home|tmp|private|var)\/|atrium\/(plan|item)-/, `${f}: a path or a branch`);
  }
});
