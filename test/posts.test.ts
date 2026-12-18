// What makes an office more than the people who happen to be in it: a goal, a memory, skills,
// and things it does by the clock. And posts: lasting duties that are no project, held by one
// agent who is hired when work comes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import { due, parseWhen, whenText } from "../src/hub/routines.ts";
import { vendorArgs } from "../src/adapters/launch.ts";
import type { AgentAdapter, AgentEvent, Platform, Routine, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  stopped = false;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.stopped = true; this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const tick = () => new Promise((r) => setTimeout(r, 20));

function company(store = new Store(":memory:")) {
  const root = tmp("atrium-projects-"), posts = tmp("atrium-posts-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const adapters: Fake[] = [];
  const hub = new Hub({
    // What an older server.ts gave: the hub takes it no more, and starts nobody with it.
    extraMcp: (own = []) => ({ tracker: {}, ...Object.fromEntries(own.map((n) => [n, {}])) }),
    store, projectsRoot: root, postsRoot: posts, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
  });
  hub.updateSettings({ taskTimeoutMin: 0 });
  return { hub, adapters, root, posts, store };
}

test("when a routine runs: times of day, intervals, days, as the user writes them", () => {
  assert.deepEqual(parseWhen("8:00"), { at: "08:00", every: undefined, from: undefined, to: undefined, days: undefined });
  assert.deepEqual(parseWhen("17:30, 08:00 weekdays"), { at: "08:00,17:30", every: undefined, from: undefined, to: undefined, days: [1, 2, 3, 4, 5] });
  assert.deepEqual(parseWhen("every 30m 09:00 - 18:00 mon-fri"), { at: "", every: 30, from: "09:00", to: "18:00", days: [1, 2, 3, 4, 5] });
  assert.equal(parseWhen("every 2h sat,sun").every, 120);
  assert.deepEqual(parseWhen("every 2h sat,sun").days, [0, 6]);
  assert.deepEqual(parseWhen("9:00 fri-mon").days, [0, 1, 5, 6]);
  for (const w of ["08:00, 17:30 weekdays", "every 30m 09:00-18:00 weekdays", "every 2h weekends", "09:00 mon,wed"]) assert.equal(whenText(parseWhen(w)), w);
  assert.throws(() => parseWhen("soon"), /"soon" is not a time/);
  assert.throws(() => parseWhen("every 1m"), /from 5 minutes/);
  assert.throws(() => parseWhen("every 30m 08:00"), /not both/);
  assert.throws(() => parseWhen("weekdays"), /needs a time/);

  const r = (when: string, more: Partial<Routine> = {}): Routine => ({ id: "r", text: "x", enabled: true, ...parseWhen(when), ...more });
  const at = (h: number, m: number, day = 30) => new Date(2026, 10, day, h, m); // 30 November 2026 is a Monday
  assert.equal(due(r("08:00, 17:30"), at(7, 59)), undefined);
  assert.deepEqual(due(r("08:00, 17:30"), at(8, 0)), { lastRun: "2026-11-30 08:00" });
  assert.equal(due(r("08:00, 17:30", { lastRun: "2026-11-30 08:00" }), at(12, 0)), undefined, "each time once");
  assert.deepEqual(due(r("08:00, 17:30", { lastRun: "2026-11-30 08:00" }), at(17, 31)), { lastRun: "2026-11-30 17:30" });
  assert.equal(due(r("08:00", { lastRun: "2026-11-30" }), at(9, 0)), undefined, "a routine kept by an older hub: that day is done");
  assert.equal(due(r("08:00 weekdays"), at(9, 0, 29)), undefined, "not on a Sunday");
  assert.equal(due(r("every 30m 09:00-18:00"), at(8, 0)), undefined, "outside its hours");
  assert.equal(due(r("every 30m 09:00-18:00"), at(9, 0))!.lastAt, at(9, 0).getTime());
  assert.equal(due(r("every 30m", { lastAt: at(9, 0).getTime() }), at(9, 29)), undefined);
  assert.ok(due(r("every 30m", { lastAt: at(9, 0).getTime() }), at(9, 30)));
  assert.ok(due(r("every 30m 22:00-06:00"), at(23, 0)), "hours that pass midnight");
  assert.equal(due(r("every 30m 22:00-06:00"), at(12, 0)), undefined);
  assert.equal(due(r("08:00", { enabled: false }), at(9, 0)), undefined);
});

test("memory: everyone is given what the user wants known, an office's lead what its office learned; it is tidied when full", async () => {
  const { hub, adapters, store } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.match(hub.remember(desk.id, "The user writes Traditional Chinese; answer in it."), /everyone in every office/);
  await hub.giveToTeam(desk.id, "shop", "fix the cart");
  await tick();
  const lead = hub.managerOf(hub.offices.find((o) => o.name === "shop")!.id)!;
  assert.match(adapters[1].prompts[0], /What the user wants everyone here to know[\s\S]*- The user writes Traditional Chinese; answer in it\. \(\d{4}-\d\d-\d\d, Dana\)/);
  assert.doesNotMatch(adapters[1].prompts[0], /has learned about its own work/);

  assert.match(hub.remember(lead.id, "- The cart tests need REDIS_URL set."), /memory of shop/);
  assert.match(hub.remember(lead.id, "Deploys are the user's own."), /memory of shop/);
  const shop = hub.offices.find((o) => o.name === "shop")!.id;
  assert.match(hub.memory.offices[shop], /^- The cart tests need REDIS_URL set\. \(.*\)\n- Deploys are the user's own\. \(.*\)$/);
  assert.match(hub.remember(lead.id, "x".repeat(13_000)), /Tidy it: call remember again with replace: true/);
  assert.match(hub.remember(lead.id, "Only this.", undefined, true), /memory of shop/);
  assert.equal(hub.memory.offices[shop], "Only this.");
  const everyone = hub.memory.global;
  assert.match(hub.remember(lead.id, "Everyone: no force-push.", "global"), /^Nothing was kept: only the front desk/);
  assert.equal(hub.memory.global, everyone, "a lead does not write what everyone is given");
  hub.remember(desk.id, "Everyone: no force-push.");

  // A worker is told what holds for everyone, not the office's own notes, and keeps no memory.
  const w = await hub.hire({ platform: "codex", cwd: "shop", name: "Wim" });
  hub.assign({ assigneeId: w.id, title: "look", createdBy: lead.id });
  await tick();
  assert.match(adapters[2].prompts[0], /no force-push/);
  assert.doesNotMatch(adapters[2].prompts[0], /Only this\./);
  assert.match(hub.remember(w.id, "x"), /Only a manager/);

  // The user's own edit replaces a layer; it outlives the hub.
  hub.setMemory("global", "I am Alex.");
  hub.setMemory("shop", "");
  assert.throws(() => hub.setMemory("nope", "x"), /no office nope/);
  const again = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  assert.deepEqual(again.memory, { global: "I am Alex.", offices: {} });
});

test("skills: written once, listed in every briefing, read through the office", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.match(hub.saveSkillBy(desk.id, "Mail triage", "How to sort the inbox.", "1. Skip newsletters.\n2. Draft replies."), /Kept as the skill "mail-triage"/);
  assert.match(hub.saveSkillBy(desk.id, "x y z!", "d", "b"), /Not kept: a skill's name is short/);
  assert.throws(() => hub.saveSkill({ name: "a", description: "", body: "b" }), /one line saying when/);
  assert.equal(hub.readSkill("mail-triage"), "# mail-triage\nHow to sort the inbox.\n\n1. Skip newsletters.\n2. Draft replies.");
  assert.match(hub.readSkill("nope"), /No skill "nope"\. There is: mail-triage\./);
  const w = await hub.hire({ platform: "codex", cwd: "shop", name: "Wim" });
  assert.match(hub.saveSkillBy(w.id, "a", "b", "c"), /Only a manager/);
  hub.assign({ assigneeId: w.id, title: "look" });
  await tick();
  assert.match(adapters[1].prompts[0], /Skills \(how the user wants[\s\S]*- mail-triage: How to sort the inbox\./);
  hub.saveSkill({ name: "mail-triage", description: "New.", body: "Other." });
  assert.deepEqual(hub.skills.map((k) => [k.name, k.description, k.by]), [["mail-triage", "New.", "you"]]);
  hub.removeSkill("mail-triage");
  assert.deepEqual(hub.skills, []);
});

test("a skill the office comes with: listed and read like any, never rewritten or removed, only turned off", async () => {
  const root = tmp("atrium-projects-");
  mkdirSync(join(root, "shop"), { recursive: true });
  const adapters: Fake[] = [], store = new Store(":memory:");
  const builtin = { name: "webwright", description: "Scripted browser work.", body: "Use the browser.", by: "Microsoft (Webwright)", at: 0, builtin: true };
  const hub = new Hub({ store, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", builtinSkills: () => [builtin], readDirs: ["/tmp/runs"], createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.saveSkill({ name: "mail-triage", description: "Sort the inbox.", body: "Skip newsletters." });
  assert.deepEqual(hub.skills.map((k) => [k.name, !!k.builtin, !!k.off]), [["webwright", true, false], ["mail-triage", false, false]]);
  assert.equal(hub.readSkill("webwright"), "# webwright\nScripted browser work.\n\nUse the browser.");
  assert.throws(() => hub.removeSkill("webwright"), /comes with the office: it is not removed, only turned off/);
  assert.throws(() => hub.saveSkill({ name: "webwright", description: "Mine.", body: "x" }), /comes with the office: it is not rewritten/);
  assert.equal(store.get("skills") instanceof Array && (store.get("skills") as any[]).some((k) => k.name === "webwright"), false, "kept in no store: a newer hub brings its newer text");

  const w = await hub.hire({ platform: "claude", cwd: "shop", name: "Wim" });
  assert.ok(adapters[0].started?.readDirs?.includes("/tmp/runs"), "agents may read what the office's tools write");
  hub.setSkillOff("webwright", true);
  hub.setSkillOff("mail-triage", true);
  assert.deepEqual(hub.skills.map((k) => [k.name, !!k.off]), [["webwright", true], ["mail-triage", true]]);
  assert.match(hub.readSkill("webwright"), /turned off by the user/);
  assert.match(hub.readSkill("mail-triage"), /turned off by the user/);
  hub.setSkillOff("mail-triage", false);
  hub.assign({ assigneeId: w.id, title: "look" });
  await tick();
  assert.match(adapters[0].prompts[0], /- mail-triage: Sort the inbox\./);
  assert.doesNotMatch(adapters[0].prompts[0], /webwright/, "a skill turned off is told to nobody");
  assert.throws(() => hub.setSkillOff("nope", true), /no skill nope/);
  // Turned off, it stays so after the hub starts again.
  const again = new Hub({ store, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", builtinSkills: () => [builtin], createAdapter: (p) => new Fake(p) });
  assert.equal(again.skills.find((k) => k.name === "webwright")?.off, true);
});

test("a post: a goal and no project; its holder is hired when work comes, works alone in the post's folder, and leaves when it is quiet", async () => {
  const { hub, adapters, posts } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.match(hub.createPost(desk.id, "Mail", ""), /No post was made: a post needs its goal/);
  assert.match(hub.createPost(desk.id, "Mail", "Save me the time I spend reading mail."), /Made the post "Mail"/);
  const mail = hub.offices.find((o) => o.name === "Mail")!;
  assert.equal(mail.standing, true);
  assert.throws(() => hub.saveOffice({ id: mail.id, projects: ["shop"] }), /is a post: it has a goal and no projects/);
  assert.throws(() => hub.saveOffice({ id: hub.offices[0].id, allow: ["WebSearch"] }), /only a post/);
  assert.throws(() => hub.saveOffice({ id: mail.id, allow: ["rm -rf; x"] }), /not a tool name/);
  hub.saveOffice({ id: mail.id, allow: ["mcp__gmail__gmail_search", "WebSearch"] });
  // A post's MCP servers are connections now, opened to it on the Connect page: none is named here, nor given to anyone.
  assert.throws(() => hub.saveOffice({ id: hub.offices[0].id, servers: ["gmail"] }), /請到連線頁授權/);
  assert.throws(() => hub.saveOffice({ id: mail.id, servers: ["gmail"] }), /請到連線頁授權/);
  assert.equal((adapters[0].started as any).mcp, undefined, "the front desk is given none of the MCP file's servers");
  const { needs } = await import("../src/hub/needs.ts");

  const list = hub.deskProjects(desk.id) as any;
  assert.deepEqual(list.posts, [{ name: "Mail", goal: "Save me the time I spend reading mail.", holder: null, routines: [] }]);
  assert.match(await hub.giveToPost(desk.id, "shop", "x"), /No post "shop"/);
  assert.match(await hub.giveToPost(desk.id, "mail", "What needs me today?"), /Given to the post Mail: \w+ was hired for it and does it/);
  await tick();
  const holder = hub.managerOf(mail.id)!, a = adapters[1];
  assert.equal(holder.cwd, join(posts, mail.id));
  assert.ok(existsSync(holder.cwd));
  assert.equal(a.started!.readOnly, false);
  assert.equal(a.started!.office.role, "post");
  assert.equal(a.started!.space, "Mail");
  assert.equal((a.started as any).mcp, undefined, "nor is a post's holder");
  assert.deepEqual(a.started!.allow, [`Edit(/${holder.cwd}/**)`, `Write(/${holder.cwd}/**)`, "mcp__gmail__gmail_search", "WebSearch"]);
  assert.match(a.prompts[0], /You hold the post "Mail"[\s\S]*The goal of this post, in the user's words:\nSave me the time I spend reading mail\.[\s\S]*# Request from the user \(through the front desk\)\nWhat needs me today\?/);
  assert.match(a.prompts[0], /It holds no files yet\. Read them with your file tools \(Read, Glob, Grep\), not the shell/);
  writeFileSync(join(holder.cwd, "seen.md"), "- two mails\n");
  // Every briefing ends with the language the user reads; the setting changes it for whoever is told next.
  assert.match(a.prompts[0], /\nLanguage: write everything the user reads [^\n]* in English\.$/);

  assert.equal(needs(hub).filter((n) => n.kind === "setup").length, 0, "a post without projects is as it should be");
  // What it may use without asking reaches Claude Code's own permissions.
  const args = vendorArgs("claude", tmp("atrium-launch-"), a.started!);
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk", "what it was not allowed is refused, not judged by the CLI");

  assert.match(hub.answerUser(holder.id, "Two mails need you."), /The user has it/);
  a.finish();
  await tick();
  const task = hub.snapshot().tasks.find((t) => t.assigneeId === holder.id)!;
  assert.deepEqual([task.status, task.summary, task.assigneeName, task.assigneeRole, task.officeId], ["done", "Two mails need you.", holder.name, "manager", mail.id]);

  // Quiet: it leaves at once, with no handover turn; what it said stays, with its name.
  hub.sweep(Date.now() + 21 * 60_000);
  await tick();
  assert.equal(hub.managerOf(mail.id), undefined);
  assert.equal(a.prompts.length, 1);
  assert.equal(hub.snapshot().tasks.find((t) => t.id === task.id)!.assigneeName, holder.name);

  // The next holder is told what the post said last, and writes in the language the user now reads.
  hub.updateSettings({ language: "zh-TW" });
  await hub.giveToPost(desk.id, "Mail", "Draft the reply to the first one.");
  await tick();
  assert.match(adapters[2].prompts[0], /\nLanguage: the user reads Traditional Chinese[^\n]*$/);
  assert.match(adapters[2].prompts[0], /What this post last told the user[\s\S]*Two mails need you\./);
  // And which files the one before left, so that it reads them instead of searching for them.
  assert.match(adapters[2].prompts[0], /The files in it now: seen\.md\./);
});

test("a routine of a post hires its holder each time, and an answer with nothing new is kept quiet", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.createPost(desk.id, "Market", "Keep me up with the market without reading feeds.");
  const start = new Date(2026, 10, 30, 7, 0);
  assert.match(hub.setRoutine(desk.id, "Market", "at dawn", "x"), /No routine was set: "at" is not a time/);
  const made = hub.saveRoutine({ at: "every 30m 08:00-22:00", text: "What moved?", office: "Market" }, start);
  assert.deepEqual((hub.routinesFor(desk.id) as any[]).map((r) => [r.office, r.when, r.text]), [["Market", "every 30m 08:00-22:00", "What moved?"]]);
  assert.equal(hub.runRoutines(new Date(2026, 10, 30, 7, 40)).length, 0, "outside its hours");
  hub.runRoutines(new Date(2026, 10, 30, 8, 0));
  hub.runRoutines(new Date(2026, 10, 30, 8, 0)); // the same moment again: one hire, one task
  await tick();
  const market = hub.offices.find((o) => o.name === "Market")!, holder = hub.managerOf(market.id)!;
  assert.ok(holder, "hired for the routine");
  const mine = () => hub.snapshot().tasks.filter((t) => t.assigneeId === holder.id);
  assert.equal(mine().length, 1);
  assert.equal(mine()[0].createdBy, "routine");
  assert.match(adapters[1].prompts[0], /# Routine \(every 30m 08:00-22:00;[\s\S]*What moved\?[\s\S]*quiet: true/);

  // Still on it when the next round comes: left out, not queued.
  hub.runRoutines(new Date(2026, 10, 30, 8, 30));
  assert.equal(mine().length, 1);
  hub.answerUser(holder.id, "Nothing new.", true);
  adapters[1].finish();
  await tick();
  assert.equal(mine()[0].quiet, true);
  assert.equal(hub.runRoutines(new Date(2026, 10, 30, 9, 0)).length, 1);
  assert.equal(mine().length, 2);

  // What it found goes on a card: which routine, one sentence, the writer's own tags, and what the user has to do.
  hub.saveRoutine({ id: made.id, name: "  Market   watch  " });
  assert.equal((hub.routinesFor(desk.id) as any[])[0].name, "Market watch");
  assert.deepEqual(mine()[1].report, { routineId: made.id, from: undefined, counted: true }, "named after it was given");
  hub.answerUser(holder.id, "## Moves\n- Chips fell 4%.", false, { summary: " Chips fell 4%,\n the rest flat ", tags: ["chips", "chips", "", "TSMC", "a".repeat(40), "x", "y"], needs: "Decide on the stop order by 13:00." });
  adapters[1].finish();
  await tick();
  assert.deepEqual(mine()[1].report, { routineId: made.id, from: undefined, counted: true, summary: "Chips fell 4%, the rest flat", tags: ["chips", "TSMC", "a".repeat(16), "x"], needs: "Decide on the stop order by 13:00." });
  assert.match(adapters[1].prompts[0], /shown to the user as a card[\s\S]*summary[\s\S]*tags[\s\S]*needs/);
  // Run now, whatever the clock says. A run that found nothing asks nothing of the user, whatever was said;
  // run by hand, it is still shown (not quiet), marked as such.
  assert.equal(hub.runRoutines(new Date(2026, 10, 30, 9, 1), made.id).length, 1);
  await tick();
  assert.equal(mine()[2].report!.from, "Market watch");
  hub.answerUser(holder.id, "Nothing new.", true, { needs: "Look anyway." });
  assert.deepEqual(mine()[2].report, { routineId: made.id, from: "Market watch", counted: true, manual: true, quietly: true, summary: undefined, tags: undefined, needs: undefined });
  assert.equal(mine()[2].quiet, undefined);
  // And the desk can stop it.
  assert.match(hub.dropRoutine(desk.id, made.id), /Removed/);
  assert.deepEqual(hub.routines, []);
});

test("a routine for a project goes to its team, made for it; closing an office takes its memory and routines along", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  assert.match(hub.setRoutine(desk.id, "shop", "03:00", "Run the tests and plan fixes for what fails."), /Set for shop: 03:00 \(id \w+\)\. Someone is hired for it each time/);
  const shop = hub.offices.find((o) => o.name === "shop")!;
  assert.equal(shop.team, true);
  assert.match(hub.setGoal(desk.id, "shop", "Sell without losing a cart."), /The goal of shop is kept/);
  assert.match(hub.setRoutine(desk.id, "nowhere", "03:00", "x"), /No routine was set/);
  // Tomorrow at noon, whatever the clock says now: before 03:00 the routine would not be due at this hour tomorrow either.
  const noon = new Date(Date.now() + 24 * 3600_000);
  noon.setHours(12, 0, 0, 0);
  hub.runRoutines(noon);
  await tick();
  const lead = hub.managerOf(shop.id)!;
  assert.ok(lead);
  assert.match(adapters[1].prompts[0], /The goal of this office, in the user's words[\s\S]*Sell without losing a cart\.[\s\S]*# Routine \(03:00;/);
  hub.remember(lead.id, "Carts live in Redis.");
  await hub.fire(lead.id);
  hub.removeOffice(shop.id);
  assert.deepEqual(hub.memory.offices, {});
  assert.deepEqual(hub.routines, []);
});

test("what a post's holder was refused waits for the user, who allows it for the next holder; nothing is allowed without them", async () => {
  const { rulesFor, refusedIn } = await import("../src/hub/refused.ts");
  const { needs, answerNeed } = await import("../src/hub/needs.ts");
  // Which rules would let a command through, and whether its form is refused whatever is allowed.
  assert.deepEqual(rulesFor({ tool: "Bash", input: { command: "curl -s https://a.example/x | python3 -c 'print(1)'" } }), { rules: ["Bash(curl *)", "Bash(python3 *)"], shaped: false, show: "curl -s https://a.example/x | python3 -c 'print(1)'" });
  const loop = rulesFor({ tool: "Bash", input: { command: "cd /tmp && for s in a b; do curl -s \"https://a.example/$s\" | python3 -I -c 'x'; done" } });
  assert.deepEqual([loop.rules, loop.shaped], [["Bash(curl *)", "Bash(python3 *)"], true]);
  assert.deepEqual(rulesFor({ tool: "Bash", input: { command: "ls -la && for f in *.md; do [ -f \"$f\" ] && tail -c 600 \"$f\"; done" } }).rules, [], "only reads: there is nothing to allow");
  assert.deepEqual(rulesFor({ tool: "mcp__gmail__gmail_create_draft", input: {} }).rules, ["mcp__gmail__gmail_create_draft"]);
  assert.deepEqual(rulesFor({ tool: "Bash", input: { command: "curl -s 'https://a.example/x?a=1;b=2' | python3 -I -c \"import sys\ntry:\n  print(1)\nexcept Exception as e: print(e)\"" } }).rules, ["Bash(curl *)", "Bash(python3 *)"], "a script in quotes is an argument");

  // Looking at the post's own notes with the shell is nothing for the user to decide; anywhere else is.
  const { ownReading } = await import("../src/hub/refused.ts"), own = (command: string) => ownReading({ tool: "Bash", input: { command } }, "/x/posts/ab12");
  for (const c of ['grep -n -o "^- 2026-12-1[0-9].\\{0,40\\}" /x/posts/ab12/line.md', "tail -5 line.md | cut -c1-80", "cat '/x/posts/ab12/line.md' 2>/dev/null"]) assert.ok(own(c), c);
  for (const c of ["cat /x/posts/ab123/line.md", "cat /x/posts/ab12/../cd34/line.md", "cat ~/.ssh/id_rsa", "cat $HOME/x", "grep x --file=/etc/passwd", "cat \"/etc/passwd\"", "cat line.md > /x/posts/ab12/b", "curl -s https://a.example", "cat line.md && cat </etc/passwd"]) assert.ok(!own(c), c);

  // Claude Code's own record of a session is where a refusal is read from.
  const home = tmp("atrium-home-"), cwd = "/x/posts/ab12", dir = join(home, ".claude", "projects", "-x-posts-ab12");
  mkdirSync(dir, { recursive: true });
  const denied = "Permission to use Bash has been denied because Claude Code is running in don't ask mode. IMPORTANT: …";
  const line = (at: string, content: unknown[]) => JSON.stringify({ timestamp: at, message: { content } });
  writeFileSync(join(dir, "s.jsonl"), [
    line("2026-12-01T03:00:00.000Z", [{ type: "tool_use", id: "t0", name: "Bash", input: { command: "old" } }]),
    line("2026-12-01T03:00:01.000Z", [{ type: "tool_result", tool_use_id: "t0", is_error: true, content: denied }]),
    line("2026-12-01T04:00:00.000Z", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "curl -s https://a.example" } }, { type: "tool_use", id: "t2", name: "Read", input: { file_path: "/nope" } }]),
    line("2026-12-01T04:00:01.000Z", [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: denied }] }]),
    line("2026-12-01T04:00:01.000Z", [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: denied }]),
    line("2026-12-01T04:00:02.000Z", [{ type: "tool_result", tool_use_id: "t2", is_error: true, content: "File does not exist." }]),
    "not json",
  ].join("\n"));
  assert.deepEqual(refusedIn(cwd, Date.parse("2026-12-01T03:30:00Z"), home), [{ tool: "Bash", input: { command: "curl -s https://a.example" }, at: Date.parse("2026-12-01T04:00:01.000Z") }]);
  assert.deepEqual(refusedIn("/nowhere", 0, home), []);

  // In the office: kept once per command, shown to the user, and allowed only by them.
  const root = tmp("atrium-projects-"), posts = tmp("atrium-posts-"), adapters: Fake[] = [], store = new Store(":memory:");
  let refused: { tool: string; input: Record<string, unknown>; at: number }[] = [];
  const opts = { store, projectsRoot: root, postsRoot: posts, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p: any) => { const a = new Fake(p); adapters.push(a); return a; }, refusedIn: () => refused };
  const hub = new Hub(opts);
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.createPost(desk.id, "Market", "Keep me up with the market.");
  const market = hub.offices.find((o) => o.name === "Market")!;
  hub.saveOffice({ id: market.id, allow: ["WebFetch"] });
  await hub.giveToPost(desk.id, "Market", "How is the market?");
  await tick();
  const holder = hub.managerOf(market.id)!, a = adapters[1];
  assert.match(a.prompts[0], /a loop \(for, while\), a branch or a command inside a command is refused whatever is allowed\. Do not work around a refusal/);
  const quote = "for s in a b; do curl -s \"https://q.example/$s\" | python3 -c 'x'; done";
  refused = [{ tool: "Bash", input: { command: quote }, at: 1 }, { tool: "Bash", input: { command: "ls && for f in *; do cat \"$f\"; done" }, at: 2 }, { tool: "Bash", input: { command: "curl -s https://q.example/c | python3 -c 'y'" }, at: 3 }, { tool: "Bash", input: { command: `grep x ${holder.cwd}/notes.md` }, at: 4 }];
  hub.answerUser(holder.id, "Up.");
  a.finish();
  await tick();
  assert.deepEqual(hub.refusals.map((r) => [r.rules, r.shaped, r.count, r.by]), [[["Bash(curl *)", "Bash(python3 *)"], false, 2, holder.name]], "the same programs are one thing to decide; a loop of reads is nothing to decide");
  const card = needs(hub).find((n) => n.kind === "refused")!;
  assert.deepEqual([card.title, card.options, card.office], ["Market was refused: curl, python3", ["allow"], "Market"]);
  assert.match(card.text, /It did not run\.[\s\S]*curl -s https:\/\/q\.example\/c[\s\S]*  Bash\(curl \*\)\n  Bash\(python3 \*\)[\s\S]*can send data out/);
  assert.match(card.text, /Careful: python3 runs whatever code it is handed, so allowing it allows every command/);
  assert.deepEqual(hub.offices.find((o) => o.id === market.id)!.allow, ["WebFetch"], "seeing it allows nothing");
  assert.equal(new Hub({ ...opts, createAdapter: (p: any) => new Fake(p) }).refusals.length, 1, "it is kept across a restart");
  const was = store.get<any[]>("refusals")!;
  store.set("refusals", [...was, { ...was[0], id: "own", show: `grep -c x ${holder.cwd}/notes.md`, rules: [] }]);
  assert.deepEqual(new Hub({ ...opts, createAdapter: (p: any) => new Fake(p) }).refusals.map((r) => r.id), [was[0].id], "one kept from before, about its own notes, is gone");
  store.set("refusals", was);

  // The user may allow something narrower than what was proposed; a rule that is no tool name is refused.
  await assert.rejects(answerNeed(hub, card.id, "rm -rf; x"), /not a tool name/);
  assert.equal(hub.refusals.length, 1);
  await answerNeed(hub, card.id, "Bash(curl -s https://q.example/*)\nBash(python3 *)");
  assert.deepEqual(hub.offices.find((o) => o.id === market.id)!.allow, ["WebFetch", "Bash(curl -s https://q.example/*)", "Bash(python3 *)"]);
  assert.deepEqual([hub.refusals.length, needs(hub).filter((n) => n.kind === "refused").length], [0, 0]);

  // Refused again under other rules, it is asked again; "allow" takes what was proposed, and then it no longer comes up.
  refused = [{ tool: "Bash", input: { command: "jq . quotes.json" }, at: 4 }, { tool: "mcp__gmail__gmail_send", input: {} , at: 5 }];
  await hub.giveToPost(desk.id, "Market", "And now?");
  await tick();
  const next = adapters.at(-1)!;
  hub.answerUser(hub.managerOf(market.id)!.id, "Same.");
  next.finish();
  await tick();
  assert.deepEqual(needs(hub).filter((n) => n.kind === "refused").map((n) => n.title), ["Market was refused: jq", "Market was refused: mcp__gmail__gmail_send"]);
  await answerNeed(hub, needs(hub).find((n) => n.title.endsWith("jq"))!.id, "allow");
  assert.ok(hub.offices.find((o) => o.id === market.id)!.allow!.includes("Bash(jq *)"));
  // Put aside, it stays refused and is not shown again, however often it is tried.
  const send = needs(hub).find((n) => n.kind === "refused")!;
  hub.dismiss(send.id);
  await hub.giveToPost(desk.id, "Market", "Once more?");
  await tick();
  hub.answerUser(hub.managerOf(market.id)!.id, "Same.");
  adapters.at(-1)!.finish();
  await tick();
  assert.deepEqual([needs(hub).filter((n) => n.kind === "refused").length, hub.refusals.map((r) => [r.tool, r.count])], [0, [["mcp__gmail__gmail_send", 2]]]);
  assert.ok(!hub.offices.find((o) => o.id === market.id)!.allow!.includes("mcp__gmail__gmail_send"));
});

test("a command that only reads, refused for a folder outside the post's own: the card offers a Read rule for each folder, or says why it can offer none", async () => {
  const { rulesFor } = await import("../src/hub/refused.ts");
  const { needs, answerNeed } = await import("../src/hub/needs.ts");
  // Which rules: one per folder read outside where it works, none for its own folder, files by the folder they are in.
  const where = { cwd: "/Users/u/atrium/data/posts/p1", home: "/Users/u" }, of = (command: string) => { const { rules, noRule } = rulesFor({ tool: "Bash", input: { command } }, where); return [rules, noRule]; };
  assert.deepEqual(of("ls -t /Users/u/atrium/data/posts/p1 /Users/u/Atrium/docs/市場"), [["Read(//Users/u/Atrium/docs/市場/**)"], undefined]);
  assert.deepEqual(of('grep -rl "半碼" /Users/u/Atrium/docs/市場 /Users/u/atrium/data/posts/p1'), [["Read(//Users/u/Atrium/docs/市場/**)"], undefined]);
  assert.deepEqual(of("ls -t /Users/u/Atrium/docs/市場 /Users/u/shared/reports | sort"), [["Read(//Users/u/Atrium/docs/市場/**)", "Read(//Users/u/shared/reports/**)"], undefined], "two folders, two rules");
  assert.deepEqual(of("cat '/Users/u/My Docs/a b.txt' 2>/dev/null | head -1"), [["Read(//Users/u/My Docs/**)"], undefined], "a file: the folder it is in");
  assert.deepEqual(of("curl -s https://a.example/x | grep y /Users/u/shared/reports/a.html"), [["Bash(curl *)", "Read(//Users/u/shared/reports/**)"], undefined], "after the programs' rules");
  assert.deepEqual(of("ls -la && grep -c x notes.md"), [[], undefined], "its own folder: nothing");
  assert.deepEqual(of("grep x notes.md > /Users/u/shared/reports/out.txt"), [[], undefined], "written to, not read");
  assert.deepEqual(of("echo /Users/u/shared/reports"), [[], undefined], "a word that looks like a path");
  // Too wide, a pattern, or not written out: no Read rule at all, and why.
  for (const c of ["ls /", "ls /etc", "ls /Users", "ls /Users/u", "cat /Users/u/notes.txt", "ls /Users/u/atrium/data/posts", "ls /Users/u/shared/reports /Users/u"]) assert.deepEqual(of(c), [[], "wide"], c);
  for (const c of ["ls /Users/u/shared/*.md", "cat /Users/u/shared/a[1].md", "grep x /Users/u/shared/re?orts/a.md"]) assert.deepEqual(of(c), [[], "pattern"], c);
  for (const c of ["cat ~/.ssh/id_rsa", "cat $HOME/x", "cat ../cd34/x", "ls ~"]) assert.deepEqual(of(c), [[], "unresolved"], c);
  assert.deepEqual(of("curl -s https://a.example | grep y /etc/hosts"), [["Bash(curl *)"], "wide"], "the programs' rules stay, with why they are not enough");
  assert.deepEqual(rulesFor({ tool: "Bash", input: { command: "ls /Users/u/shared/reports" } }), { rules: [], shaped: false, show: "ls /Users/u/shared/reports" }, "asked without where it ran: as before");

  // In the hub: the card of each, and what allowing it does.
  const store = new Store(":memory:"), dir = tmp("atrium-read-refused-"), root = join(dir, "p"), posts = join(dir, "posts"), docs = join(dir, "docs"), reports = join(dir, "shared", "reports"), other = join(dir, "shared", "other"), adapters: Fake[] = [];
  for (const d of [root, reports, other]) mkdirSync(d, { recursive: true });
  let refused: { tool: string; input: Record<string, unknown>; at: number }[] = [];
  const hub = new Hub({ store, projectsRoot: root, postsRoot: posts, docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p: any) => { const a = new Fake(p); adapters.push(a); return a; }, refusedIn: () => refused });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.createPost(desk.id, "Market", "Keep me up with the market.");
  const market = () => hub.offices.find((o) => o.name === "Market")!;
  hub.saveOffice({ id: market().id, allow: ["WebFetch"] });
  const turn = async (list: typeof refused) => {
    refused = list;
    await hub.giveToPost(desk.id, "Market", "How is the market?");
    await tick();
    hub.answerUser(hub.managerOf(market().id)!.id, "Up.");
    adapters.at(-1)!.finish();
    await tick();
  };
  const cards = () => needs(hub).filter((n) => n.kind === "refused");
  await turn([]);
  const own = hub.managerOf(market().id)!.cwd;
  await turn([
    { tool: "Bash", input: { command: `ls -t ${own} ${join(docs, "Market")}` }, at: 1 },
    { tool: "Bash", input: { command: `grep -rl x ${reports} ${own}` }, at: 2 },
    { tool: "Bash", input: { command: `ls ${reports} ${other}` }, at: 3 },
    { tool: "Bash", input: { command: "ls /etc" }, at: 4 },
    { tool: "Bash", input: { command: `ls ${join(dir, "shared")}/*.md` }, at: 5 },
  ]);
  assert.deepEqual(hub.refusals.map((r) => [r.rules, r.noRule]), [[[`Read(/${reports}/**)`], undefined], [[`Read(/${reports}/**)`, `Read(/${other}/**)`], undefined], [[], "wide"], [[], "pattern"]], "its own folder and its own documents are nothing to decide");
  const [one, two, wide, pattern] = cards();
  assert.deepEqual([one.title, one.options, one.noRule], ["Market was refused: reading reports", ["allow"], undefined]);
  assert.match(one.text, new RegExp(`  Read\\(/${reports.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\*\\*\\)\\n[\\s\\S]*A Read rule lets its commands read the files in that folder: nothing is written`));
  assert.deepEqual([two.options, two.noRule], [["allow"], undefined]);
  assert.deepEqual([wide.title, wide.options, wide.noRule], ["Market was refused: shell", [], "wide"]);
  assert.match(wide.text, /too wide to open[\s\S]*It cannot be allowed as it is\. To let it through, write a Read rule yourself/);
  assert.deepEqual([pattern.options, pattern.noRule], [[], "pattern"]);
  assert.match(pattern.text, /holds what a rule takes as a pattern/);
  // With none to offer, "allow" is refused with a why the page can tell apart, and nothing is allowed.
  await assert.rejects(answerNeed(hub, wide.id, "allow"), (e: any) => e.why === "no-rule" && /no rule to allow/.test(e.message));
  assert.deepEqual(market().allow, ["WebFetch"]);
  // Allowed, the rule is the post's, and the card that needed it and one more keeps only what is missing.
  await answerNeed(hub, one.id, "allow");
  assert.deepEqual(market().allow, ["WebFetch", `Read(/${reports}/**)`]);
  assert.deepEqual(cards().map((n) => n.id), [two.id, wide.id, pattern.id]);
  await answerNeed(hub, two.id, "allow");
  assert.deepEqual(market().allow, ["WebFetch", `Read(/${reports}/**)`, `Read(/${other}/**)`]);
  // The same commands again: what is allowed by now comes up no more, what has no rule is counted.
  await turn([{ tool: "Bash", input: { command: `ls ${reports} ${other}` }, at: 6 }, { tool: "Bash", input: { command: "ls /etc" }, at: 7 }]);
  assert.deepEqual(hub.refusals.map((r) => [r.show, r.count]), [["ls /etc", 2], [`ls ${join(dir, "shared")}/*.md`, 1]]);

  // Kept from before this was known (no rule, no why): read again when the hub starts; one about the post's own documents is gone.
  const was = store.get<any[]>("refusals")!, old = (id: string, show: string) => ({ ...was[0], id, show, rules: [], noRule: undefined, count: 1 });
  store.set("refusals", [old("docs", `ls -t ${own} ${join(docs, "Market")}`), old("read", `grep -rl x ${join(dir, "shared", "new")} ${own}`), old("home", "ls ~/Desktop"), old("known", `ls ${reports}`)]);
  const again = new Hub({ store, projectsRoot: root, postsRoot: posts, docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p: any) => new Fake(p) });
  assert.deepEqual(again.refusals.map((r) => [r.id, r.rules, r.noRule]), [["read", [`Read(/${join(dir, "shared", "new")}/**)`], undefined], ["home", [], "unresolved"]], "and one whose folder is allowed by now");
});

test("a rule for a post is a rule as Claude Code writes one: a word that is none is refused with a why, and allows nothing", async (t) => {
  const { isRule, RuleError } = await import("../src/hub/refused.ts");
  const { needs, answerNeed } = await import("../src/hub/needs.ts");
  const { Login, SESSION_COOKIE } = await import("../src/hub/login.ts");
  const { createHubHttpServer } = await import("../src/hub/server.ts");
  const { Uploads } = await import("../src/hub/uploads.ts");
  for (const r of ["WebSearch", "WebFetch", "Bash", "Read", "Write", "Edit", "Bash(curl *)", "Bash(curl -s http://127.0.0.1:3000/*)", "Bash(python3 *)", "Edit(//Users/u/Atrium/docs/市場/**)", "Read(//Users/u/My Docs/**)", "Write(./a.md)", "Edit(~/notes/*)",
    "mcp__gmail__gmail_search", "mcp__gmail-personal__gmail_search", "mcp__gmail", "mcp__gmail__*", "mcp(office/*)", "command(*)", "write_file(*)"]) assert.ok(isRule(r), r);
  for (const r of ["Retry", "retry", "allow", "ok", "Yes", "執行", "放行", "Bash()", "Bash(", "mcp__", "rm -rf; x", "&&", "Edit(//x/**); rm -rf /", `Bash(${"x".repeat(200)})`, ""]) assert.ok(!isRule(r), r);
  assert.ok(isRule("Retry", new Set(["Retry"])), "named: what the post was refused, or was allowed before");

  const store = new Store(":memory:"), dir = tmp("atrium-rule-"), root = join(dir, "p"), adapters: Fake[] = [];
  mkdirSync(root);
  let refused: { tool: string; input: Record<string, unknown>; at: number }[] = [];
  const hub = new Hub({ store, projectsRoot: root, postsRoot: join(dir, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p: any) => { const a = new Fake(p); adapters.push(a); return a; }, refusedIn: () => refused });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.createPost(desk.id, "Market", "Keep me up with the market.");
  const market = () => hub.offices.find((o) => o.name === "Market")!;
  hub.saveOffice({ id: market().id, allow: ["WebFetch"] });
  refused = [{ tool: "Bash", input: { command: "jq . quotes.json" }, at: 1 }, { tool: "BrandNewTool", input: {}, at: 2 }];
  await hub.giveToPost(desk.id, "Market", "How is the market?");
  await tick();
  hub.answerUser(hub.managerOf(market().id)!.id, "Up.");
  adapters.at(-1)!.finish();
  await tick();
  const [jq, fresh] = needs(hub).filter((n) => n.kind === "refused");

  // Over HTTP, as the page sends it: 400 with the why, and the list as it was.
  const login = new Login(join(dir, "login.json"));
  login.setPassword("correct horse battery");
  const cookie = `${SESSION_COOKIE}=${login.signIn("correct horse battery", { here: true })}`, hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as import("node:net").AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); }));
  const answer = async (id: string, text: string) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/needs/answer`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ id, text }) });
    return [r.status, await r.json()];
  };
  for (const word of ["Retry", "Yes please", "執行"]) assert.deepEqual(await answer(jq.id, word), [400, { error: `not a tool name: ${word}`, why: "not-a-rule" }]);
  assert.deepEqual([market().allow, needs(hub).filter((n) => n.kind === "refused").length], [["WebFetch"], 2], "nothing allowed, both still wait");
  await assert.rejects(answerNeed(hub, jq.id, "Bash(jq *)\nRetry"), (e: any) => e instanceof RuleError && e.why === "not-a-rule", "one line that is none: none of them is taken");
  assert.deepEqual(market().allow, ["WebFetch"]);
  // A tool Claude Code got since this list was written is allowed from its own card.
  assert.deepEqual(await answer(fresh.id, "allow"), [200, { ok: true }]);
  assert.deepEqual(await answer(jq.id, "Bash(jq -r *)"), [200, { ok: true }]);
  assert.deepEqual(market().allow, ["WebFetch", "BrandNewTool", "Bash(jq -r *)"]);
  // The post's own settings take the same; a word kept from before stays through a change of something else, and of the list.
  assert.throws(() => hub.saveOffice({ id: market().id, allow: ["WebFetch", "Retry"] }), (e: any) => e instanceof RuleError && e.why === "not-a-rule" && /not a tool name: Retry/.test(e.message));
  store.set("offices", store.get<any[]>("offices")!.map((o) => (o.id === market().id ? { ...o, allow: ["WebFetch", "Retry"] } : o)));
  const again = new Hub({ store, projectsRoot: root, postsRoot: join(dir, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p: any) => new Fake(p) });
  assert.deepEqual(again.saveOffice({ id: market().id, goal: "Another goal." }).allow, ["WebFetch", "Retry"]);
  assert.deepEqual(again.saveOffice({ id: market().id, allow: ["WebFetch", "Retry", "mcp__gmail-personal__gmail_search", "Read(//Users/u/shared/**)"] }).allow, ["WebFetch", "Retry", "mcp__gmail-personal__gmail_search", "Read(//Users/u/shared/**)"]);
  assert.throws(() => again.saveOffice({ id: market().id, allow: ["WebFetch", "Again"] }), /not a tool name: Again/);
});

test("posts that belong together are duties of one office: each keeps its own goal, tools and routines", async () => {
  const { hub, adapters } = company();
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const { needs } = await import("../src/hub/needs.ts");
  assert.match(hub.createPost(desk.id, "Mail", "Save me reading mail.", "Assistant"), /Made the post "Mail" in the office Assistant\./);
  assert.match(hub.createPost(desk.id, "Market", "Keep me up with the market.", "assistant"), /in the office Assistant/);
  assert.match(hub.createPost(desk.id, "News", "x", "Mail"), /No post was made: Mail is not an office of posts/);
  const home = hub.offices.find((o) => o.name === "Assistant")!, mail = hub.offices.find((o) => o.name === "Mail")!, market = hub.offices.find((o) => o.name === "Market")!;
  assert.deepEqual([home.group, home.standing, mail.within, market.within], [true, undefined, home.id, home.id]);
  hub.saveOffice({ id: home.id, goal: "Write to me briefly." });
  hub.saveOffice({ id: mail.id, allow: ["mcp__gmail__gmail_search"] });
  hub.saveOffice({ id: market.id, allow: ["WebSearch"] });

  // The office itself holds nothing: no manager, no projects, no routine.
  await assert.rejects(hub.hire({ platform: "claude", role: "manager", office: home.id }), /is an office of posts: its duties are held/);
  assert.throws(() => hub.saveRoutine({ at: "08:00", text: "x", office: "Assistant" }), /give the routine to one of its duties/);
  assert.throws(() => hub.saveOffice({ id: home.id, within: home.id }), /only a post can be a duty/);
  assert.throws(() => hub.removeOffice(home.id), /still has the duties Mail, Market/);
  assert.equal(needs(hub).filter((n) => n.kind === "setup").length, 0);
  assert.deepEqual((hub.deskProjects(desk.id) as any).posts.map((p: any) => [p.name, p.office]), [["Mail", "Assistant"], ["Market", "Assistant"]]);

  // Two duties at the same moment: each gets its own holder, with its own tools, told what the office says to all.
  hub.saveRoutine({ at: "08:00", text: "Read the mail.", office: "Mail" }, new Date(2026, 10, 30, 7, 0));
  hub.saveRoutine({ at: "08:00", text: "What moved?", office: "Market" }, new Date(2026, 10, 30, 7, 0));
  hub.runRoutines(new Date(2026, 10, 30, 8, 0));
  await tick();
  const a = hub.managerOf(mail.id)!, b = hub.managerOf(market.id)!;
  assert.ok(a && b && a.id !== b.id);
  assert.notEqual(a.cwd, b.cwd);
  const [pa, pb] = [adapters[1], adapters[2]];
  assert.ok(pa.started!.allow!.includes("mcp__gmail__gmail_search") && !pa.started!.allow!.includes("WebSearch"));
  assert.ok(pb.started!.allow!.includes("WebSearch") && !pb.started!.allow!.includes("mcp__gmail__gmail_search"));
  assert.match(pa.prompts[0], /You hold the post "Mail" of the office "Assistant"[\s\S]*What the user says to everyone in the office "Assistant":\nWrite to me briefly\.[\s\S]*The goal of this post, in the user's words:\nSave me reading mail\./);

  // A duty can be moved out, and the office closed once it has none.
  hub.saveOffice({ id: market.id, within: null });
  assert.equal(hub.offices.find((o) => o.id === market.id)!.within, undefined);
  assert.throws(() => hub.removeOffice(home.id), /still has the duties Mail/);
});
