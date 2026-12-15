// A turn that ends without a report: the manager and the front desk are read-only without plan
// mode, the card says first why nothing was reported (its last screen under that), and a cancelled
// plan whose work is in main is said to be that, not failed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { stateView } from "../src/hub/server.ts";
import { missingReport } from "../src/hub/reports.ts";
import { spent } from "../src/hub/quota.ts";
import { READ_ONLY_DENY, vendorArgs } from "../src/adapters/launch.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { commitAll, git } from "../src/hub/git.ts";
import { IN_MAIN, ITEM_ST, itemStatus, planLabel } from "../src/hub/ui/plan-status.js";
import type { AgentAdapter, AgentEvent, Plan, Platform, StartOptions } from "../src/core/types.ts";
import { makeRepo, tmp } from "./repo.ts";

// Elements enough for md.js: their tag, attributes and what is in them.
class Node {
  tag: string; attrs: Record<string, unknown> = {}; kids: unknown[] = [];
  constructor(tag: string) { this.tag = tag; }
  set className(v: string) { this.attrs.class = v; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = v; }
  append(...k: unknown[]) { this.kids.push(...k); }
}
Object.assign(globalThis, { Node, document: { createElement: (t: string) => new Node(t) } });
const { answer } = await import("../src/hub/ui/md.js");
const text = (x: any): string => (typeof x === "string" ? x : x.kids.map(text).join("\n"));
/** The card's lines in order: [the first line, …], and the screen in its <pre>. */
const lines = (x: any): string[] => (typeof x === "string" ? [x] : x.kids.flatMap((k: any) => (typeof k === "string" ? [k] : k.tag === "pre" ? [`<pre>${text(k)}`] : lines(k))));

const APP = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8");
const office = { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role: "manager" as const };

test("a read-only agent starts in no plan mode, and cannot write a file or run a command that does", () => {
  const dir = tmp("atrium-noreport-launch-");
  for (const role of ["manager", "desk"] as const) {
    const args = vendorArgs("claude", join(dir, role), { cwd: dir, readOnly: true, office: { ...office, role } });
    assert.ok(!args.includes("plan"), `${role}: no plan mode`);
    assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk", `${role}: what would be a question is refused`);
    const off = args[args.indexOf("--disallowedTools") + 1].split(",");
    for (const t of ["Edit", "Write", "NotebookEdit", "EnterPlanMode", "ExitPlanMode", "AskUserQuestion", "Agent", "Task"]) assert.ok(off.includes(t), `${role}: ${t} is not given`);
    const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    assert.deepEqual(settings.permissions.deny, READ_ONLY_DENY);
    for (const r of ["Edit", "Write", "NotebookEdit", "Bash(rm:*)", "Bash(git commit:*)", "Bash(git push:*)"]) assert.ok(settings.permissions.deny.includes(r), `${role}: ${r} refused`);
    assert.equal(settings.permissions.defaultMode, undefined);
    assert.ok(settings.permissions.allow.includes("mcp__office__*"), `${role}: the office tools still work`);
  }
  // A worker is not read-only: nothing of this.
  const worker = vendorArgs("claude", join(dir, "worker"), { cwd: dir, office: { ...office, role: "worker" } });
  assert.ok(!worker.includes("--permission-mode"));
  assert.equal(JSON.parse(readFileSync(worker[worker.indexOf("--settings") + 1], "utf8")).permissions.deny, undefined);
});

test("why a turn ended without a report, from its last words", () => {
  assert.equal(missingReport("⏺ Updated plan\n  ⎿  /plan to preview\n✻ Cooked for 3s"), "plan-mode");
  assert.equal(missingReport("計畫寫在 /Users/x/.claude/plans/hazy-oasis.md。"), "plan-mode");
  assert.equal(missingReport("anything", { spent: true }), "spent");
  assert.equal(missingReport("anything", { timedOut: true }), "timeout");
  assert.equal(missingReport("⎿  User declined the tool call\n⎿  Interrupted · What should Claude do instead?"), "cancelled");
  assert.equal(missingReport("已完成交接紀錄。"), "none");
  assert.equal(missingReport(undefined), "none");
  // Claude Code's newer words for a used-up account, and when it starts over.
  const now = Date.UTC(2026, 11, 15, 4, 0);
  assert.deepEqual(spent("⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 116h11m57s.", now), { until: now + (116 * 60 + 11) * 60_000 });
});

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(_text: string) { this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  /** It ends with these words on its screen and no report. */
  stopSaying(text: string) { this.events.emit({ type: "text", text }); this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));

test("a lead's turn without a report: the task says why, and the card says it first in Chinese, its screen under it", async () => {
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const lead = await hub.hire({ platform: "claude", role: "manager", name: "Vera" });
  const turn = async (last: string) => {
    const t = hub.assign({ assigneeId: lead.id, title: "Why", body: "# Request from the user\nwhy?" });
    await tick();
    adapters[0].stopSaying(last);
    await tick();
    return hub.snapshot().tasks.find((x) => x.id === t.id)!;
  };
  const planned = await turn("⏺ Updated plan\n  ⎿  /plan to preview\n完整計畫在 /Users/x/.claude/plans/a.md。");
  const used = await turn("plans and items.\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 5h0m3s.");
  const quiet = await turn("已完成交接紀錄。");

  assert.equal(planned.report?.missing, "plan-mode");
  assert.equal(used.report?.missing, "spent");
  assert.equal(used.status, "failed", "nothing was done");
  assert.equal(used.report?.spent?.platform, "claude");
  assert.ok(used.report?.spent?.until, "and when it starts over");
  assert.equal(quiet.report?.missing, "none");
  for (const t of [planned, used, quiet]) assert.match(t.summary!, /^\(no report; last words\)/, "the screen is kept as before");

  const first = (t: typeof planned) => lines(answer(t.summary, t.report))[0];
  assert.equal(first(planned), "在 plan mode 裡只寫了計畫，沒有回覆");
  assert.match(first(used), /^額度用完（.+ 重置），沒有回覆$/);
  assert.equal(first(quiet), "沒有呼叫回報工具");
  assert.equal(lines(answer(planned.summary, planned.report)).at(-1), "<pre>⏺ Updated plan\n  ⎿  /plan to preview\n完整計畫在 /Users/x/.claude/plans/a.md。", "the last screen, under the reason");
  // Stopped by the office after its time limit: the office's words come first in the summary; the card still starts with why.
  const stopped = lines(answer("stopped by the office: still not finished after 60 minutes\nThe worker reported: (no report; last words) ⏺ Bash(npm test)", { missing: "timeout" }));
  assert.deepEqual([stopped[0], stopped.at(-1)], ["逾時，office 把它停下了，沒有回覆", "<pre>⏺ Bash(npm test)"]);
  assert.equal(lines(answer("(no report; last words) ⎿  Interrupted", { missing: "cancelled" }))[0], "被取消，沒有回覆");
  // An older task, with no reason kept: said as before. A real answer is the answer.
  assert.equal(lines(answer("(no report; last words) x"))[0], "沒有正式回報");
  assert.doesNotMatch(text(answer("好了，做完了。", { missing: "none" })), /沒有呼叫回報工具/);
  // The conversation hands the task's report to the card.
  assert.match(APP, /p\.t\.summary \? answer\(p\.t\.summary, p\.t\.report\) :/);
  assert.match(APP, /answer\(p\.t\.summary \?\? "", p\.t\.report\)/);
});

test("a cancelled plan whose work is in main says so, and what failed on its way is not shown as failed", () => {
  const root = makeRepo(), store = new Store(":memory:"), now = Date.now();
  // The plan's branch with its one finished item, merged into main by hand; its check had said FAIL.
  git(root, ["branch", "atrium/plan-in"]);
  git(root, ["checkout", "-q", "atrium/plan-in"]);
  writeFileSync(join(root, "a.txt"), "a\n");
  const done = commitAll(root, "w1")!;
  git(root, ["checkout", "-q", "main"]);
  git(root, ["merge", "-q", "--no-ff", "-m", "Merge atrium/plan-in", "atrium/plan-in"]);
  // Another, never merged.
  git(root, ["checkout", "-q", "-b", "atrium/plan-out"]);
  writeFileSync(join(root, "b.txt"), "b\n");
  const away = commitAll(root, "w1 elsewhere")!;
  git(root, ["checkout", "-q", "main"]);
  const plan = (id: string, branch: string, commit: string): Plan => ({
    id, title: id, proposedBy: "m", status: "cancelled", branch, repos: [root], createdAt: now, updatedAt: now - 1000,
    items: [
      { id: "w1", to: "Tomas", title: "work", kind: "work", status: "done", commit } as Plan["items"][number],
      { id: "c1", to: "Iris", title: "check", kind: "check", status: "failed" } as Plan["items"][number],
    ],
  });
  store.savePlan(plan("in", "atrium/plan-in", done));
  store.savePlan(plan("out", "atrium/plan-out", away));
  // Its branch deleted since: its finished items' commits are enough.
  store.savePlan(plan("gone", "atrium/plan-gone", done));
  // Cancelled before anything was done: nothing of it is in main.
  store.savePlan({ ...plan("none", "atrium/plan-none", done), items: [{ id: "w1", to: "Tomas", title: "work", kind: "work", status: "cancelled" } as Plan["items"][number]] });

  const hub = new Hub({ store, projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => { throw new Error("no agent here"); } });
  const plans = stateView(hub.snapshot() as any).plans as (Plan & { inMain?: { at: number } })[];
  const of = (id: string) => plans.find((p) => p.id === id)!;
  assert.ok(of("in").inMain, "noted, and given to the page");
  assert.ok(of("gone").inMain);
  assert.equal(of("out").inMain, undefined);
  assert.equal(of("none").inMain, undefined);
  assert.equal(of("in").updatedAt, now - 1000, "noting it does not move the plan up the list");
  assert.ok(store.listPlans().find((p) => p.id === "in")!.inMain, "kept");

  // What the page says of it: the plan list, the plan's detail and the search all use these.
  assert.equal(planLabel(of("in")), IN_MAIN);
  assert.equal(IN_MAIN, "已取消（內容已在 main）");
  assert.equal(planLabel(of("out")), "取消");
  const shown = (p: Plan) => p.items.map((i) => ITEM_ST[itemStatus(i, p) as keyof typeof ITEM_ST][1]);
  assert.deepEqual(shown(of("in")), ["✔ 完成", "取消"], "the old FAIL is not a failure now");
  assert.deepEqual(shown(of("out")), ["✔ 完成", "✖ 失敗"]);
  assert.match(APP, /import \{ ITEM_ST, planLabel, planChip, itemStatus \} from "\/ui\/plan-status\.js";/);
  assert.match(APP, /h\("span", \{ class: `chip \$\{planChip\(p, LIVE\.has\(p\.status\)\)\}` \}, planLabel\(p\)\)/, "the plan list");
  assert.match(APP, /const \[cls, label\] = ITEM_ST\[itemStatus\(i, p\)\]/, "the plan's items in its detail");
  assert.match(APP, /\}, planLabel\(p\)\),\n\s+h\("span", \{\}, v\.office/, "the plan's detail");
  assert.doesNotMatch(APP, /PLAN_ST\[/, "nowhere says the plan's bare status any more");
});
