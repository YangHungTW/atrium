// A usage limit: read from the last words of a turn that gave no report, shown as what it is,
// and a reason to leave a routine out until the platform's usage starts over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { modelMatches, signInNeeded, spent } from "../src/hub/quota.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

// What Claude Code had on its screen on 2 December, 11:00: the end of what it was asked, then why it stopped.
const CLAUDE = `plans and items. Code, commands, commit messages, file names and identifiers stay as the project has them.
  ⎿  You've hit your 5-hour limit · resets 12:20pm (Asia/Taipei)
⏺ Usage limit reached · set to continue automatically at 12:20pm
  ⚠ Usage limit reached · limit resets 12:20pm
    Continuing automatically at 12:20pm · Esc to cancel · /usage-credits to continue now`;
const taipei = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h - 8, mi);

test("spent: the vendors' words for a usage limit, and when it starts over", () => {
  const now = taipei(2026, 12, 2, 11, 0);
  assert.deepEqual(spent(CLAUDE, now), { until: taipei(2026, 12, 2, 12, 20) });
  assert.deepEqual(spent("⚠ Usage limit reached · limit resets 12:20pm (Asia/Taipei)", now), { until: taipei(2026, 12, 2, 12, 20) });
  assert.deepEqual(spent("You’ve hit your session limit · resets at 3pm (Asia/Taipei)", now), { until: taipei(2026, 12, 2, 15, 0) });
  // A time that has passed today is tomorrow's; midnight and noon are read as a clock says them.
  assert.deepEqual(spent("You've hit your 5-hour limit · resets 1am (Asia/Taipei)", now), { until: taipei(2026, 12, 3, 1, 0) });
  assert.deepEqual(spent("You've hit your 5-hour limit · resets 12am (Asia/Taipei)", now), { until: taipei(2026, 12, 3, 0, 0) });
  assert.deepEqual(spent("You've hit your 5-hour limit · resets 12pm (Asia/Taipei)", now), { until: taipei(2026, 12, 2, 12, 0) });
  // With a day, as the weekly limit and Codex say it; another zone than the hub's.
  assert.deepEqual(spent("You've hit your weekly limit · resets Dec 5, 9am (Asia/Taipei)", now), { until: taipei(2026, 12, 5, 9, 0) });
  assert.deepEqual(spent("You've hit your weekly limit · resets Jan 2 at 9:30am (UTC)", now), { until: Date.UTC(2027, 0, 2, 9, 30) });
  assert.deepEqual(spent("You've hit your 5-hour limit · resets 8pm (America/New_York)", now), { until: Date.UTC(2026, 11, 3, 1, 0) });
  const local = new Date(now); local.setHours(local.getHours() + 2, 0, 0, 0);
  const said = `${local.getHours() % 12 || 12}:00 ${local.getHours() < 12 ? "AM" : "PM"}`;
  assert.deepEqual(spent(`■ You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), or try again at ${said}.`, now), { until: local.getTime() }, "no zone: the hub's own clock");
  assert.deepEqual(spent(`You've hit your usage limit. Try again at Dec 5th, 2026 ${said}.`, now), { until: new Date(2026, 11, 5, local.getHours(), 0).getTime() });
  // Said, without a time that can be read: marked, and no more.
  assert.deepEqual(spent("You've hit your usage limit. Try again later.", now), {});
  assert.deepEqual(spent("Usage limit reached", now), {});
  assert.deepEqual(spent("You've hit your 5-hour limit · resets 25pm", now), {});
  assert.deepEqual(spent("You've hit your 5-hour limit · resets Foo 5, 9am", now), {});
  assert.deepEqual(spent("You've hit your weekly limit · resets Dec 5, 2028 9am", now), {}, "further off than any limit lasts");
  // Model-specific limits carry known model family names (fable/opus/sonnet/haiku, optional version); everything else is platform-wide.
  assert.deepEqual(spent("You've hit your Fable limit · resets Dec 7 at 7am (Asia/Taipei)", now), { model: "Fable", until: taipei(2026, 12, 7, 7, 0) });
  assert.deepEqual(spent("You've hit your Opus 5.5 limit · resets 3pm (Asia/Taipei)", now), { model: "Opus 5.5", until: taipei(2026, 12, 2, 15, 0) });
  assert.deepEqual(spent("You've hit your sonnet-4.5 limit · resets 3pm (Asia/Taipei)", now), { model: "sonnet 4.5", until: taipei(2026, 12, 2, 15, 0) });
  assert.deepEqual(spent("You've hit your HAIKU limit · resets 3pm (Asia/Taipei)", now), { model: "HAIKU", until: taipei(2026, 12, 2, 15, 0) });
  assert.deepEqual(spent("You've hit your Fable limit. Try again later.", now), { model: "Fable" });
  assert.deepEqual(spent("You've hit your Claude limit · resets 3pm (Asia/Taipei)", now), { until: taipei(2026, 12, 2, 15, 0) });
  assert.deepEqual(spent("You've hit your 5h limit · resets 3pm (Asia/Taipei)", now), { until: taipei(2026, 12, 2, 15, 0) });
  assert.deepEqual(spent("You've hit your org's monthly limit · resets Dec 7 at 7am (Asia/Taipei)", now), { until: taipei(2026, 12, 7, 7, 0) });
  assert.deepEqual(spent("You've hit your 7-day limit · resets Dec 7 at 7am (Asia/Taipei)", now), { until: taipei(2026, 12, 7, 7, 0) });
  assert.equal(modelMatches("claude-fable-5-2", "Fable"), true);
  assert.equal(modelMatches("fable", "Fable"), true);
  assert.equal(modelMatches("claude-opus-5-5", "Fable"), false);
  assert.equal(modelMatches(undefined, "Fable"), false);
  assert.equal(modelMatches("claude-opus-5-5", "Opus 5.5"), true);
  assert.equal(modelMatches("claude-opus-4-5", "Opus 5.5"), false);
  // Not a usage limit.
  assert.equal(spent("The tests failed: the rate limit of the API resets at 3pm", now), undefined);
  assert.equal(spent("You've hit your fast limit · resets in 5m", now), undefined);
  assert.equal(spent("", now), undefined);
});

// Two endings seen in real use that were taken for nothing in particular, and failed task after task.
const QUOTA = "⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 116h11m57s. Error ID: b1ad782d-…";
const SIGN_IN = "⚠ Sign-in update needed\n  ⎿  Your sign-in is missing permissions that are now required, so some requests may fail. Run /logout to …";

test("spent: a quota reached, with how long from now it resets; sign-in needed is told apart, and is no limit", () => {
  const now = taipei(2026, 12, 2, 11, 0);
  assert.deepEqual(spent(QUOTA, now), { until: now + (116 * 60 + 11) * 60_000 }, "to the minute");
  assert.deepEqual(spent("⚠ Individual quota reached. Resets in 45m.", now), { until: now + 45 * 60_000 });
  assert.deepEqual(spent("Usage limit reached · Resets in 2h5m", now), { until: now + (2 * 60 + 5) * 60_000 });
  assert.deepEqual(spent("⚠ Individual quota reached. Resets in 40d.", now), {}, "further off than any limit lasts: no time");
  assert.deepEqual(spent("⚠ Individual quota reached. Please upgrade your subscription.", now), {});
  assert.equal(spent(SIGN_IN, now), undefined);
  assert.equal(signInNeeded(SIGN_IN), true);
  assert.equal(signInNeeded("Invalid API key · Please run /login"), true);
  assert.equal(signInNeeded(QUOTA), false);
  assert.equal(signInNeeded("I signed in to the test server and the tests pass."), false);
});

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  /** It ends with these words on its screen and no report. */
  stopSaying(text: string) { this.events.emit({ type: "text", text }); this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));

function company(opts: { skipSpent?: boolean; store?: Store } = {}) {
  const adapters: Fake[] = [], store = opts.store ?? new Store(":memory:");
  const hub = new Hub({ store, projectsRoot: tmp("atrium-projects-"), postsRoot: tmp("atrium-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", skipSpent: opts.skipSpent, createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  return { hub, adapters, store };
}
/** A time of day two hours from now, as Claude Code writes it, and the moment it means. */
function later() {
  const d = new Date(); d.setHours(d.getHours() + 2, 0, 0, 0);
  return { said: `${d.getHours() % 12 || 12}${d.getHours() < 12 ? "am" : "pm"}`, until: d.getTime() };
}
async function post(w: ReturnType<typeof company>) {
  const desk = await w.hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  w.hub.createPost(desk.id, "LINE", "Watch the chat for me.");
  const o = w.hub.offices.find((x) => x.name === "LINE")!;
  const routine = w.hub.saveRoutine({ at: "every 30m", text: "What is new on the chat?", office: "LINE", name: "LINE" }, new Date(Date.now() - 3600_000));
  const runs = () => w.hub.snapshot().tasks.filter((t) => t.createdBy === "routine").sort((a, b) => a.createdAt - b.createdAt);
  const round = async (at: number, only?: string) => { w.hub.runRoutines(new Date(at), only); await tick(); };
  return { o, routine, runs, round, mine: () => w.hub.routines.find((r) => r.id === routine.id)! };
}

test("a run that ends on a usage limit is marked so with the time it starts over, and the routine is left out until then", async () => {
  const w = company(), p = await post(w), { said, until } = later();
  await p.round(Date.now());
  assert.equal(p.runs().length, 1);
  w.adapters.at(-1)!.stopSaying(`as the project has them.\n  ⎿  You've hit your 5-hour limit · resets ${said}\n  ⚠ Usage limit reached · limit resets ${said}`);
  await tick();
  assert.equal(p.runs()[0].status, "failed");
  assert.deepEqual(p.runs()[0].report, { routineId: p.routine.id, from: "LINE", counted: true, spent: { platform: "claude", until }, missing: "spent" });
  assert.match(p.runs()[0].summary!, /^\(no report; last words\)[\s\S]*Usage limit reached/, "the words themselves are kept as before");

  // Before that time: not given, and the routine says why and until when. Asked again a minute later, it says the same.
  await p.round(until - 30 * 60_000);
  assert.equal(p.runs().length, 1);
  assert.deepEqual(p.mine().skipped, { platform: "claude", until, at: until - 30 * 60_000 });
  await p.round(until - 29 * 60_000);
  assert.equal(p.mine().skipped!.at, until - 30 * 60_000);
  assert.equal(p.runs().length, 1);
  // Kept across a restart.
  const again = company({ store: w.store });
  again.hub.runRoutines(new Date(until - 20 * 60_000));
  await tick();
  assert.equal(again.hub.snapshot().tasks.filter((t) => t.createdBy === "routine").length, 1);

  // "Run now" is the user's own word: given all the same.
  await p.round(until - 10 * 60_000, p.routine.id);
  assert.equal(p.runs().length, 2);
  assert.equal(p.mine().skipped, undefined);
  w.adapters.at(-1)!.stopSaying(`You've hit your 5-hour limit · resets ${said}`);
  await tick();
  await p.round(until - 5 * 60_000);
  assert.equal(p.runs().length, 2);
  assert.ok(p.mine().skipped);

  // The time has come: given as the clock says, and nothing says it was left out.
  await p.round(until + 60_000);
  assert.equal(p.runs().length, 3);
  assert.equal(p.mine().skipped, undefined);
});

test("a usage limit without a time that can be read is marked and holds nothing back; nor does one when the hub is told not to skip", async () => {
  const w = company(), p = await post(w);
  await p.round(Date.now());
  w.adapters.at(-1)!.stopSaying("You've hit your usage limit. Try again later.");
  await tick();
  assert.deepEqual(p.runs()[0].report, { routineId: p.routine.id, from: "LINE", counted: true, spent: { platform: "claude" }, missing: "spent" });
  await p.round(Date.now() + 31 * 60_000);
  assert.equal(p.runs().length, 2, "given the next time round");
  assert.equal(p.mine().skipped, undefined);
  // A turn that ends with a report is no usage limit, whatever words it has in it.
  const holder = w.hub.managerOf(p.o.id)!;
  w.hub.answerUser(holder.id, "Someone wrote: usage limit reached · resets 9pm.");
  w.adapters.at(-1)!.stopSaying("done");
  await tick();
  assert.equal(p.runs()[1].status, "done");
  assert.equal(p.runs()[1].report!.spent, undefined);

  const off = company({ skipSpent: false }), q = await post(off), { said } = later();
  await q.round(Date.now());
  off.adapters.at(-1)!.stopSaying(`You've hit your 5-hour limit · resets ${said}`);
  await tick();
  assert.ok(q.runs()[0].report!.spent!.until, "marked all the same");
  await q.round(Date.now() + 31 * 60_000);
  assert.equal(q.runs().length, 2);
  assert.equal(q.mine().skipped, undefined);
});

test("a per-model limit (e.g. Fable) skips only routines on that model; other Claude models keep running and do not clear Fable", async () => {
  const w = company(), { said, until } = later();
  const fableOffice = w.hub.saveOffice({ name: "分析", standing: true, goal: "做深度分析" });
  const opusOffice = w.hub.saveOffice({ name: "LINE", standing: true, goal: "看 LINE" });
  const defaultOffice = w.hub.saveOffice({ name: "信箱", standing: true, goal: "看信箱" });
  const fableHolder = await w.hub.hire({ platform: "claude", role: "manager", office: fableOffice.id, model: "claude-fable-5-2" });
  const opusHolder = await w.hub.hire({ platform: "claude", role: "manager", office: opusOffice.id, model: "claude-opus-5-5" });
  const defaultHolder = await w.hub.hire({ platform: "claude", role: "manager", office: defaultOffice.id });

  const startAt = Date.now() - 3600_000;
  const rFable = w.hub.saveRoutine({ at: "every 30m", text: "跑分析", office: "分析", name: "分析" }, new Date(startAt));
  const rOpus = w.hub.saveRoutine({ at: "every 30m", text: "看 LINE", office: "LINE", name: "LINE" }, new Date(startAt));
  const rDefault = w.hub.saveRoutine({ at: "every 30m", text: "看信箱", office: "信箱", name: "信箱" }, new Date(startAt));
  const runsOf = (hub: Hub, id: string) => hub.snapshot().tasks.filter((t) => t.createdBy === "routine" && t.report?.routineId === id);

  // Trigger all three; Fable hits its model limit, Opus & default succeed.
  w.hub.runRoutines(new Date(Date.now()));
  await tick();
  assert.equal(runsOf(w.hub, rFable.id).length, 1);
  assert.equal(runsOf(w.hub, rOpus.id).length, 1);
  assert.equal(runsOf(w.hub, rDefault.id).length, 1);

  w.adapters[0].stopSaying(`You've hit your Fable limit · resets ${said}`);
  w.hub.answerUser(opusHolder.id, "沒有新訊息。", true);
  w.adapters[1].stopSaying("done");
  w.hub.answerUser(defaultHolder.id, "沒有新信。", true);
  w.adapters[2].stopSaying("done");
  await tick();

  assert.deepEqual(runsOf(w.hub, rFable.id)[0].report, { routineId: rFable.id, from: "分析", counted: true, spent: { platform: "claude", model: "Fable", until }, missing: "spent" });
  assert.equal(fableHolder.model, "claude-fable-5-2");

  // Next tick before reset: Fable routine is skipped with model="Fable", while Opus and default Claude routines run normally.
  const mid = until - 30 * 60_000;
  w.hub.runRoutines(new Date(mid));
  await tick();
  assert.equal(runsOf(w.hub, rFable.id).length, 1, "Fable routine skipped");
  assert.deepEqual(w.hub.routines.find((r) => r.id === rFable.id)!.skipped, { platform: "claude", model: "Fable", until, at: mid });
  assert.equal(runsOf(w.hub, rOpus.id).length, 2, "Opus routine still runs");
  assert.equal(runsOf(w.hub, rDefault.id).length, 2, "default Claude routine still runs");
  assert.equal(w.hub.routines.find((r) => r.id === rOpus.id)!.skipped, undefined);

  // Opus succeeding does not clear Fable's limit.
  w.hub.answerUser(opusHolder.id, "沒有新訊息。", true);
  w.adapters[1].stopSaying("done");
  w.hub.answerUser(defaultHolder.id, "沒有新信。", true);
  w.adapters[2].stopSaying("done");
  await tick();
  w.hub.runRoutines(new Date(until - 20 * 60_000));
  await tick();
  assert.equal(runsOf(w.hub, rFable.id).length, 1, "Fable stays skipped after Opus succeeded");

  // Persists across restart (with platform-level model setting matching Fable).
  const again = company({ store: w.store });
  again.hub.updateSettings({ platforms: { claude: { model: "claude-fable-5-2" } } });
  again.hub.runRoutines(new Date(until - 10 * 60_000));
  await tick();
  assert.equal(runsOf(again.hub, rFable.id).length, 1, "Fable still skipped after restart");

  // Once reset time passes, Fable resumes and skipped clears.
  w.hub.runRoutines(new Date(until + 60_000));
  await tick();
  assert.equal(runsOf(w.hub, rFable.id).length, 2, "Fable resumes after reset");
  assert.equal(w.hub.routines.find((r) => r.id === rFable.id)!.skipped, undefined);
});

test("a platform-wide limit without a model name (e.g. 5-hour limit) skips every model on that platform and resumes after reset", async () => {
  const w = company(), { said, until } = later();
  const fableOffice = w.hub.saveOffice({ name: "分析", standing: true, goal: "做深度分析" });
  const opusOffice = w.hub.saveOffice({ name: "LINE", standing: true, goal: "看 LINE" });
  await w.hub.hire({ platform: "claude", role: "manager", office: fableOffice.id, model: "claude-fable-5-2" });
  const opusHolder = await w.hub.hire({ platform: "claude", role: "manager", office: opusOffice.id, model: "claude-opus-5-5" });

  const startAt = Date.now() - 3600_000;
  const rFable = w.hub.saveRoutine({ at: "every 30m", text: "跑分析", office: "分析", name: "分析" }, new Date(startAt));
  const rOpus = w.hub.saveRoutine({ at: "every 30m", text: "看 LINE", office: "LINE", name: "LINE" }, new Date(startAt));
  const runsOf = (id: string) => w.hub.snapshot().tasks.filter((t) => t.createdBy === "routine" && t.report?.routineId === id);

  w.hub.runRoutines(new Date(Date.now()));
  await tick();
  // Opus finishes first, then Fable hits a platform-wide 5-hour limit (no model name).
  w.hub.answerUser(opusHolder.id, "done", true);
  w.adapters[1].stopSaying("done");
  w.adapters[0].stopSaying(`You've hit your 5-hour limit · resets ${said}`);
  await tick();

  // Both Fable and Opus are skipped before reset.
  const mid = until - 20 * 60_000;
  w.hub.runRoutines(new Date(mid));
  await tick();
  assert.equal(runsOf(rFable.id).length, 1);
  assert.equal(runsOf(rOpus.id).length, 1);
  assert.deepEqual(w.hub.routines.find((r) => r.id === rFable.id)!.skipped, { platform: "claude", until, at: mid });
  assert.deepEqual(w.hub.routines.find((r) => r.id === rOpus.id)!.skipped, { platform: "claude", until, at: mid });

  // Both resume after reset time.
  w.hub.runRoutines(new Date(until + 60_000));
  await tick();
  assert.equal(runsOf(rFable.id).length, 2);
  assert.equal(runsOf(rOpus.id).length, 2);
  assert.equal(w.hub.routines.find((r) => r.id === rFable.id)!.skipped, undefined);
  assert.equal(w.hub.routines.find((r) => r.id === rOpus.id)!.skipped, undefined);
});

test("unknown qualifiers (Claude limit, 5h limit, org's monthly limit) skip the whole platform across models", async () => {
  for (const phrase of [
    "You've hit your Claude limit",
    "You've hit your 5h limit",
    "You've hit your org's monthly limit",
  ]) {
    const w = company(), { said, until } = later();
    const fableOffice = w.hub.saveOffice({ name: "分析", standing: true, goal: "做深度分析" });
    const opusOffice = w.hub.saveOffice({ name: "LINE", standing: true, goal: "看 LINE" });
    await w.hub.hire({ platform: "claude", role: "manager", office: fableOffice.id, model: "claude-fable-5-2" });
    const opusHolder = await w.hub.hire({ platform: "claude", role: "manager", office: opusOffice.id, model: "claude-opus-5-5" });
    const startAt = Date.now() - 3600_000;
    const rFable = w.hub.saveRoutine({ at: "every 30m", text: "跑分析", office: "分析", name: "分析" }, new Date(startAt));
    const rOpus = w.hub.saveRoutine({ at: "every 30m", text: "看 LINE", office: "LINE", name: "LINE" }, new Date(startAt));
    const runsOf = (id: string) => w.hub.snapshot().tasks.filter((t) => t.createdBy === "routine" && t.report?.routineId === id);

    w.hub.runRoutines(new Date(Date.now()));
    await tick();
    w.hub.answerUser(opusHolder.id, "done", true);
    w.adapters[1].stopSaying("done");
    w.adapters[0].stopSaying(`${phrase} · resets ${said}`);
    await tick();

    assert.equal(runsOf(rFable.id)[0].report?.spent?.model, undefined, `${phrase} must not set model`);
    const mid = until - 20 * 60_000;
    w.hub.runRoutines(new Date(mid));
    await tick();
    assert.equal(runsOf(rFable.id).length, 1, `${phrase}: Fable skipped`);
    assert.equal(runsOf(rOpus.id).length, 1, `${phrase}: Opus skipped`);
    assert.deepEqual(w.hub.routines.find((r) => r.id === rFable.id)!.skipped, { platform: "claude", until, at: mid });
    assert.deepEqual(w.hub.routines.find((r) => r.id === rOpus.id)!.skipped, { platform: "claude", until, at: mid });
  }
});

test("an account that must sign in again: the run fails saying so, and the routine is left out for a while or until a turn works again", async () => {
  const w = company(), p = await post(w), t0 = Date.now();
  await p.round(t0 - 10 * 60_000); // by the clock, so that it is due again within the half hour
  w.adapters.at(-1)!.stopSaying(`as the project has them.\n${SIGN_IN}`);
  await tick();
  const [first] = p.runs(), cw = first.report!.cannotWork!;
  assert.equal(first.status, "failed");
  assert.equal(first.report!.spent, undefined, "no usage limit");
  assert.deepEqual({ ...cw, until: 0 }, { platform: "claude", reason: "signin", until: 0 });
  assert.ok(cw.until >= t0 + 30 * 60_000 && cw.until <= Date.now() + 30 * 60_000, "tried again after half an hour");
  assert.deepEqual((p.mine() as any).last.cannotWork, cw, "the routine's last run carries it, for the page to say");
  assert.equal((p.mine() as any).last.kind, "failed");
  // Meanwhile the clock gives it nobody, and says why.
  await p.round(cw.until - 60_000);
  assert.equal(p.runs().length, 1);
  assert.deepEqual(p.mine().skipped, { platform: "claude", until: cw.until, at: cw.until - 60_000, reason: "signin" });
  // Signed in again and run by hand: a turn that ends with a report clears it before the half hour is up.
  await p.round(cw.until - 50_000, p.routine.id);
  const holder = w.hub.managerOf(p.o.id)!;
  w.hub.answerUser(holder.id, "Nothing new.", true, { summary: "nothing new" });
  w.adapters.at(-1)!.stopSaying("done");
  await tick();
  assert.equal(p.runs()[1].status, "done");
  assert.equal(p.runs()[1].report!.cannotWork, undefined);
  await p.round(cw.until - 40_000);
  assert.equal(p.runs().length, 3, "given by the clock again");
  assert.equal(p.mine().skipped, undefined);
});

test("turns in a row that fail at once without a word hold the platform off; quick turns that end normally, with a report or without, never do", async () => {
  const w = company(), p = await post(w);
  const holder = () => w.hub.managerOf(p.o.id)!;
  const end = (stopReason: string) => { const a = w.adapters.at(-1)!; a.events.emit({ type: "done", stopReason }); a.events.emit({ type: "status", status: "idle" }); };
  const given = () => p.round(Date.now(), p.routine.id);
  const failing = async () => { await given(); end("error"); await tick(); };
  const quiet = async () => { await given(); end("end_turn"); await tick(); }; // a briefing, a handover: ends normally, no report
  const answered = async () => { await given(); w.hub.answerUser(holder().id, "Nothing new.", true, { summary: "nothing new" }); end("end_turn"); await tick(); };
  const held = () => p.runs().filter((t) => t.report!.cannotWork).length;
  // Quick turns without a report that end normally are ordinary: never held off, however many.
  for (let i = 0; i < 4; i++) await quiet();
  assert.equal(held(), 0);
  // Two failed ones, then one that ends normally: the count starts over. The same with an answered one.
  await failing(); await failing(); await quiet();
  await failing(); await failing(); await answered();
  await failing(); await failing();
  assert.equal(held(), 0);
  // The third failed one in a row: held off, noted on that run.
  await failing();
  const third = p.runs().at(-1)!, cw = third.report!.cannotWork!;
  assert.equal(third.status, "failed");
  assert.equal(cw.reason, "silent");
  assert.equal(cw.platform, "claude");
  const count = p.runs().length;
  await p.round(cw.until - 60_000);
  assert.equal(p.runs().length, count, "not given by the clock meanwhile");
  assert.equal(p.mine().skipped?.reason, "silent");
  // After the half hour, tried again by the clock; a turn with a report clears what is left.
  await p.round(cw.until + 60_000);
  assert.equal(p.runs().length, count + 1);
  w.hub.answerUser(holder().id, "Nothing new.", true, { summary: "nothing new" }); end("end_turn"); await tick();
  assert.equal(held(), 1);
  assert.equal(p.mine().skipped, undefined);
});
