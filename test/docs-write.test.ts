// Who writes the documents of write-doc: the front desk, a lead and a post's holder each write in
// their office's own folder of the user's documents folder (~/Atrium/docs/<office>/), made for
// them before they start, and nowhere else, as a hook decides by where each file really lands;
// share_doc finds a document there by the same name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import type { AddressInfo } from "node:net";
import { ownFolder } from "../src/hub/docs.ts";
import { rulesFor } from "../src/hub/refused.ts";
import { READ_ONLY_DENY, plainHost, unscopedWrite, vendorArgs } from "../src/adapters/launch.ts";
import { docsDecision } from "../src/adapters/docs-hook.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
  platform: Platform; events = emitter<AgentEvent>(); prompts: string[] = []; started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {} answer() {} async stop() { this.events.emit({ type: "status", status: "offline" }); }
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const office = { script: "/x/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "abc", role: "manager" as const };

/** The folders the hub gave an agent's hook, as vendorArgs wrote them beside its settings; none without the hook. */
function hookOf(args: string[]): { dirs: string[]; matcher?: string; command?: string } {
  const settings = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
  const hook = settings.hooks?.PreToolUse?.[0];
  if (!hook) return { dirs: [] };
  const config = join(dirname(args[args.indexOf("--settings") + 1]), "docs-hook.json");
  return { dirs: JSON.parse(readFileSync(config, "utf8")).dirs, matcher: hook.matcher, command: hook.hooks[0].command };
}
/** What the hook says of a tool call, as Claude Code would give it. */
const says = (dirs: string[], file: unknown, tool = "Write", cwd = "/") => docsDecision({ tool_name: tool, tool_input: { file_path: file, content: "x" }, cwd }, dirs);
const allowed = (dirs: string[], file: unknown, tool = "Write", cwd = "/") => says(dirs, file, tool, cwd)?.allow === true;

test("a read-only agent with a folder of its own: Edit and Write are given and a hook decides them by that folder, which no permission rule names; no command that writes is given back", () => {
  const dir = tmp("atrium-docs-write-"), docs = join(dir, "docs"), mine = join(docs, "市場"), project = join(dir, "p");
  for (const d of [mine, join(docs, "其他"), project]) mkdirSync(d, { recursive: true });
  for (const role of ["manager", "desk"] as const) {
    const args = vendorArgs("claude", join(dir, role), { cwd: project, readOnly: true, writeDirs: [mine], office: { ...office, role } });
    assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk", `${role}: what is not allowed is refused, not asked`);
    const off = args[args.indexOf("--disallowedTools") + 1].split(",");
    assert.ok(!off.includes("Write") && !off.includes("Edit"), `${role}: Write and Edit are given, for the hook to decide`);
    for (const t of ["NotebookEdit", "EnterPlanMode", "ExitPlanMode", "AskUserQuestion", "Agent", "Task"]) assert.ok(off.includes(t), `${role}: ${t} is still not given`);
    const { permissions } = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    assert.ok(!permissions.allow.some((r: string) => /^(Edit|Write|NotebookEdit|MultiEdit)\b/.test(r) || r.includes(mine)), `${role}: no rule names a folder to write in`);
    assert.deepEqual(permissions.deny, READ_ONLY_DENY.filter((r) => r !== "Edit" && r !== "Write"));
    for (const r of ["NotebookEdit", "Bash(rm:*)", "Bash(mv:*)", "Bash(cp:*)", "Bash(tee:*)", "Bash(touch:*)", "Bash(mkdir:*)", "Bash(git commit:*)", "Bash(git push:*)"]) assert.ok(permissions.deny.includes(r), `${role}: ${r} still refused`);
    assert.ok(!permissions.allow.some((r: string) => r.startsWith("Bash")), `${role}: no command is allowed`);
    const hook = hookOf(args);
    assert.deepEqual(hook.dirs, [mine]);
    assert.equal(hook.matcher, "Edit|Write|MultiEdit|Read");
    assert.equal(hook.command, [process.execPath, fileURLToPath(new URL("../src/adapters/docs-hook.ts", import.meta.url)), join(dir, role, "docs-hook.json")].map((w) => `'${w}'`).join(" "), "the hub's node, its script, its config: nothing the agent writes");
    assert.ok(allowed(hook.dirs, join(mine, "market-2026-12-16.html")));
    for (const p of [join(docs, "x.html"), join(docs, "其他", "x.html"), join(mine, "..", "其他", "x.html"), join(project, "x.html")]) assert.ok(!allowed(hook.dirs, p), `${role}: not ${p}`);
  }
  // Without a folder of its own, a read-only agent is as it was: no file tool that writes at all, and no hook.
  const none = vendorArgs("claude", join(dir, "plain"), { cwd: project, readOnly: true, office });
  assert.ok(["Edit", "Write", "NotebookEdit"].every((t) => none[none.indexOf("--disallowedTools") + 1].split(",").includes(t)));
  assert.deepEqual(JSON.parse(readFileSync(none[none.indexOf("--settings") + 1], "utf8")).permissions.deny, READ_ONLY_DENY);
  assert.deepEqual(hookOf(none).dirs, []);
  // A post's holder: still in dontAsk, the hook deciding by the folders it was given.
  const post = vendorArgs("claude", join(dir, "post"), { cwd: project, allow: [`Edit(/${project}/**)`, "WebSearch"], writeDirs: [mine, project], office: { ...office, role: "post" } });
  assert.equal(post[post.indexOf("--permission-mode") + 1], "dontAsk");
  assert.deepEqual(hookOf(post).dirs, [mine, project]);
  assert.ok(!allowed(hookOf(post).dirs, join(docs, "其他", "x.html")), "not another office's documents");
});

test("the hook: a write lands in the agent's own folder or is refused, by where it really lands; a read there is let through and one elsewhere left alone", () => {
  const dir = tmp("atrium-docs-hook-"), docs = join(dir, "docs"), mine = join(docs, "市場"), project = join(dir, "p"), outside = join(dir, "outside");
  for (const d of [join(mine, "sub"), join(docs, "市場2"), join(docs, "其他"), project, outside]) mkdirSync(d, { recursive: true });
  writeFileSync(join(mine, "old.html"), "x");
  writeFileSync(join(project, "keep.txt"), "x");
  writeFileSync(join(outside, "target.html"), "x");
  symlinkSync(outside, join(mine, "out"));
  symlinkSync(join(outside, "target.html"), join(mine, "link.html"));
  const dirs = [mine];
  // As the agent writes it: joined, never normalized (path.join would take a .. away before the file system sees it).
  const raw = (...parts: string[]) => parts.join("/");
  // Let through: a new file, a file that is there, a folder in it, one that is not there yet, and a path from the agent's folder.
  for (const p of [join(mine, "new.html"), join(mine, "old.html"), join(mine, "sub", "s.html"), join(mine, "new-dir", "deeper", "n.html"), raw(mine, "sub", "..", "up.html")]) assert.ok(allowed(dirs, p), p);
  for (const tool of ["Edit", "MultiEdit"]) assert.ok(allowed(dirs, join(mine, "old.html"), tool), tool);
  assert.ok(allowed(dirs, "市場/rel.html", "Write", docs), "a path from where the agent is");
  // Refused: a way up, another office, the documents folder itself, a name that only begins alike,
  // out through a link (to a folder or a file), a project's file, a path that cannot be said.
  for (const p of [raw(mine, "..", "其他", "a.html"), raw(mine, "..", "a.html"), join(docs, "其他", "b.html"), join(docs, "root.html"), docs, mine, join(docs, "市場2", "c.html"), `${mine}2/x.html`,
    join(mine, "out", "d.html"), raw(mine, "out", "..", "e.html"), raw(mine, "out", "..", "..", "其他", "f.html"), join(mine, "link.html"), join(project, "keep.txt"), join(project, "new.html"), raw(mine, ".."), raw(mine, "sub", "..", "..", "x.html")]) {
    const d = says(dirs, p);
    assert.equal(d?.allow, false, p);
    assert.match(d!.reason, /只能寫在自己 office 的文件資料夾|不是可以寫的檔案路徑/);
  }
  assert.ok(!allowed(dirs, "../其他/x.html", "Write", mine), "a relative way up");
  // Input it cannot read: refused, with the reason in Chinese.
  for (const bad of [undefined, null, "Write", 42, {}, { tool_input: {} }, { tool_input: { file_path: "" } }, { tool_input: { file_path: 7 } }, { tool_input: { file_path: "a\0b" }, cwd: mine }, { tool_input: { file_path: "rel.html" } }, { tool_input: { file_path: "rel.html" }, cwd: "relative" }])
    assert.equal(docsDecision(bad, dirs)?.allow, false, JSON.stringify(bad));
  assert.match(docsDecision(undefined, dirs)!.reason, /讀不到/);
  assert.equal(says([], join(mine, "x.html"))?.allow, false, "no folder given: nothing is written");
  assert.equal(says([join(dir, "gone")], join(dir, "gone", "x.html"))?.allow, false, "a folder that is not there");
  // Read: in its folder, let through; elsewhere, no word (its permissions as they are); out through a link, not let through.
  assert.equal(says(dirs, join(mine, "old.html"), "Read")?.allow, true);
  assert.equal(says(dirs, join(project, "keep.txt"), "Read"), undefined);
  assert.equal(says(dirs, join(mine, "link.html"), "Read"), undefined);
  // An office named as a pattern: its own folder only, never another's.
  for (const name of ["**", "市*", "[市]場", "a?"]) {
    const own = join(docs, name);
    mkdirSync(own, { recursive: true });
    assert.ok(allowed([own], join(own, "x.html")), `${name}: its own`);
    for (const p of [join(mine, "x.html"), join(docs, "x.html"), join(docs, "其他", "x.html"), raw(own, "..", "市場", "x.html")]) assert.ok(!allowed([own], p), `${name}: not ${p}`);
  }
});

test("the hook as Claude Code runs it: its answer on stdout, and a refusal when anything goes wrong", () => {
  const dir = tmp("atrium-docs-hook-run-"), mine = join(dir, "市場");
  mkdirSync(mine);
  const config = join(dir, "docs-hook.json");
  writeFileSync(config, JSON.stringify({ dirs: [mine] }));
  const script = fileURLToPath(new URL("../src/adapters/docs-hook.ts", import.meta.url));
  const run = (input: string, conf = config) => spawnSync(process.execPath, [script, conf], { input, encoding: "utf8" });
  const answer = (r: ReturnType<typeof run>) => JSON.parse(r.stdout).hookSpecificOutput;
  const ok = run(JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(mine, "a.html") }, cwd: dir }));
  assert.equal(ok.status, 0);
  assert.deepEqual([answer(ok).hookEventName, answer(ok).permissionDecision], ["PreToolUse", "allow"]);
  const no = run(JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(dir, "b.html") }, cwd: dir }));
  assert.deepEqual([no.status, answer(no).permissionDecision], [0, "deny"]);
  assert.match(answer(no).permissionDecisionReason, /只能寫在自己 office 的文件資料夾/);
  const garbled = run("not json");
  assert.deepEqual([garbled.status, answer(garbled).permissionDecision], [0, "deny"]);
  const read = run(JSON.stringify({ tool_name: "Read", tool_input: { file_path: join(dir, "c.txt") }, cwd: dir }));
  assert.deepEqual([read.status, read.stdout], [0, ""], "a read elsewhere: no word");
  // Its config missing or wrong: exit 2, which Claude Code takes as a refusal.
  for (const conf of [join(dir, "none.json"), script]) {
    const r = run(JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(mine, "a.html") }, cwd: dir }), conf);
    assert.equal(r.status, 2, conf);
    assert.match(r.stderr, /檢查寫入位置時出錯/);
  }
  writeFileSync(config, JSON.stringify({ dirs: ["relative"] }));
  assert.equal(run(JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(mine, "a.html") }, cwd: dir })).status, 2);
});

test("an office's own documents folder: by its name, made when missing, and none for a name or a folder that would lead out", () => {
  const root = tmp("atrium-docs-own-");
  const mine = ownFolder(root, "市場")!;
  assert.equal(mine, join(root, "市場"));
  assert.ok(lstatSync(mine).isDirectory());
  assert.equal(ownFolder(root, "市場"), mine, "made once, found again");
  assert.equal(ownFolder(root, " Sales team "), join(root, "Sales team"));
  // A name in decomposed form is the same folder as the composed one.
  assert.equal(ownFolder(root, "Café"), join(root, "Café"));
  for (const bad of ["", "  ", "a/b", "a\\b", "..", ".", ".hidden", "../up", "x\0y"]) assert.equal(ownFolder(root, bad), undefined, JSON.stringify(bad));
  assert.ok(!existsSync(join(root, "a")), "nothing is made for a name that is refused");
  // A link with an office's name is no folder of its own: it leads out.
  const outside = tmp("atrium-docs-outside-");
  symlinkSync(outside, join(root, "LINE"));
  assert.equal(ownFolder(root, "LINE"), undefined);
  // The documents folder reached through a link: the real folder is what is written in and looked for.
  const link = join(tmp("atrium-docs-link-"), "docs");
  symlinkSync(root, link);
  assert.equal(ownFolder(link, "市場"), join(link, "市場"), "named as the documents folder is");
  assert.equal(realpathSync(ownFolder(link, "市場")!), mine);
});

test("the front desk, a lead and a post's holder start with their office's documents folder made and theirs to write; a worker does not; share_doc finds what they wrote there", async () => {
  const dir = tmp("atrium-docs-hub-"), projects = join(dir, "p"), posts = join(dir, "posts");
  mkdirSync(join(projects, "shop"), { recursive: true });
  // The documents folder as the user may have it: a link to where it really is.
  const real = join(dir, "real-docs"), docs = join(dir, "docs");
  mkdirSync(real);
  symlinkSync(real, docs);
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: projects, postsRoot: posts, docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });

  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const main = hub.officeName(desk);
  assert.deepEqual(adapters[0].started!.writeDirs, [join(docs, main)], "the front desk: the main office's folder");
  assert.ok(lstatSync(join(real, main)).isDirectory(), "made before it starts");

  hub.saveOffice({ name: "商店", projects: ["shop"] });
  const lead = await hub.hire({ platform: "claude", role: "manager", name: "Lee", office: "商店" });
  assert.deepEqual(adapters[1].started!.writeDirs, [join(docs, "商店")]);
  const worker = await hub.hire({ platform: "claude", cwd: join(projects, "shop"), name: "Wu" });
  assert.equal(adapters[2].started!.writeDirs, undefined, "a worker asks, as before");
  assert.ok(worker);

  assert.match(hub.createPost(desk.id, "市場", "每天整理台股和美股的市場脈動。"), /Made the post "市場"/);
  await hub.giveToPost(desk.id, "市場", "現在執行一次試試");
  await tick();
  const holder = hub.managerOf(hub.offices.find((o) => o.name === "市場")!.id)!;
  const started = adapters.at(-1)!.started!;
  const mine = join(docs, "市場");
  assert.deepEqual(started.writeDirs, [mine, holder.cwd], "its office's documents, and its post's own folder where it keeps its notes");
  assert.ok(lstatSync(mine).isDirectory(), "~/Atrium/docs/市場 is there before Jun writes");
  const { dirs } = hookOf(vendorArgs("claude", tmp("atrium-docs-launch-"), started));
  // The hook goes by where a file really lands: the folder as the skill names it (through the link), and as it really is.
  for (const p of [join(mine, "market.html"), join(real, "市場", "market.html"), join(holder.cwd, "seen.md")]) assert.ok(allowed(dirs, p), p);
  for (const root of [docs, real])
    for (const p of [join(root, "商店", "x.html"), join(root, main, "x.html"), join(root, "x.html"), join(root, "市場", "..", "商店", "x.html"), join(projects, "shop", "x.html"), join(posts, "x.html")]) assert.ok(!allowed(dirs, p), `not ${p}`);

  // What write-doc tells each of them: their own folder.
  assert.match(hub.readSkill("write-doc", undefined, holder.id), new RegExp(`Write your documents in ${mine}/`));
  assert.match(hub.readSkill("write-doc", undefined, lead.id), new RegExp(`Write your documents in ${join(docs, "商店")}/`));
  assert.doesNotMatch(hub.readSkill("write-doc", undefined, worker.id), /## Yours/);

  // Written there, under the name the user knows (through the link, as the skill says it), it is shared.
  writeFileSync(join(docs, "市場", "market-2026-12-16-2220.html"), "<title>市場脈動</title>");
  assert.match(hub.shareDoc(holder.id, join(docs, "市場", "market-2026-12-16-2220.html")), /^Shared market-2026-12-16-2220\.html/);
  assert.match(hub.shareDoc(holder.id, "~/nope/none.html"), /No file at/);
  const shared = hub.docs.list(true).find((d) => d.path === "market-2026-12-16-2220.html")!;
  assert.deepEqual([shared.root, shared.title, shared.share?.byName], ["~市場", "市場脈動", holder.name]);
  assert.equal(hub.docs.folderOf("~市場", "market-2026-12-16-2220.html"), mine);
});

test("the hook that fails refuses the write: the front desk, a lead and a post's holder get it with onFailure block; a worker's settings have no hook and are as they were", async () => {
  const dir = tmp("atrium-docs-fail-"), projects = join(dir, "p"), docs = join(dir, "docs");
  mkdirSync(join(projects, "shop"), { recursive: true });
  mkdirSync(docs);
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: projects, postsRoot: join(dir, "posts"), docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.saveOffice({ name: "商店", projects: ["shop"] });
  await hub.hire({ platform: "claude", role: "manager", name: "Lee", office: "商店" });
  await hub.hire({ platform: "claude", cwd: join(projects, "shop"), name: "Wu" });
  hub.createPost(desk.id, "市場", "每天整理台股和美股的市場脈動。");
  await hub.giveToPost(desk.id, "市場", "現在執行一次試試");
  await tick();
  // The settings Claude Code is started with, from what the hub started each of them with.
  const settingsOf = (o: StartOptions) => { const args = vendorArgs("claude", tmp("atrium-docs-fail-launch-"), o); return JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8")); };
  const [front, lead, worker, holder] = [adapters[0], adapters[1], adapters[2], adapters.at(-1)!].map((a) => a.started!);
  assert.equal(adapters.length, 4, "the front desk, the lead, the worker, the post's holder");
  for (const [who, o] of [["the front desk", front], ["a lead", lead], ["a post's holder", holder]] as const) {
    const hooks = settingsOf(o).hooks.PreToolUse;
    assert.equal(hooks.length, 1, `${who}: the one hook`);
    assert.deepEqual(hooks[0].hooks.map((h: { type: string; onFailure?: string }) => [h.type, h.onFailure]), [["command", "block"]], `${who}: a hook that fails refuses the write`);
    assert.equal(hooks[0].hooks[0].timeout, 10, `${who}: and one that does not answer in 10 s has failed`);
  }
  // A worker: no folder of its own, no hook, and its settings as they were before there was one.
  assert.equal(worker.writeDirs, undefined);
  assert.deepEqual(settingsOf(worker), { promptSuggestionEnabled: false, skillOverrides: { "auto-mode-setup": "off" }, permissions: { allow: ["mcp__office", "mcp__office__*"] } });
});

test("a post's holder reads its own documents folder with its commands: a Read rule for that folder alone, none when its path holds a pattern's characters", () => {
  const dir = realpathSync(tmp("atrium-docs-read-")), docs = join(dir, "docs"), mine = join(docs, "市場"), others = join(docs, "其他"), own = join(dir, "posts", "ab12"), odd = join(dir, "odd[1]", "市場"), uploads = join(dir, "uploads");
  for (const d of [mine, others, own, odd, uploads]) mkdirSync(d, { recursive: true });
  const launch = (o: Partial<StartOptions>) => {
    const args = vendorArgs("claude", tmp("atrium-docs-read-launch-"), { cwd: own, office: { ...office, role: "post" }, ...o });
    return { allow: JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8")).permissions.allow as string[], tools: args[args.indexOf("--allowedTools") + 1].split(",") };
  };
  const reads = (list: string[]) => list.filter((r) => r.startsWith("Read("));
  const post = launch({ allow: [`Edit(/${own}/**)`, "WebSearch"], readDirs: [uploads], writeDirs: [mine, own] });
  assert.deepEqual(reads(post.allow), [`Read(/${uploads}/**)`, `Read(/${mine}/**)`], "what it is sent, and its own documents; where it works needs none");
  assert.deepEqual(reads(post.tools), reads(post.allow), "said on the command line too, as the other read rules are");
  for (const no of [others, `Read(/${docs}/**)`, `Read(/${dir}/**)`, `Read(/${join(dir, "posts")}/**)`]) assert.ok(!post.allow.some((r) => r.includes(no)), `not ${no}`);
  // With its sandbox on: the same rule (measured: it is enough there too).
  assert.deepEqual(reads(launch({ allow: ["WebSearch"], writeDirs: [mine, own], sandbox: { domains: [] } }).allow), [`Read(/${mine}/**)`]);
  // A link to the folder: the rule names the folder itself.
  symlinkSync(mine, join(dir, "link"));
  assert.deepEqual(reads(launch({ allow: ["WebSearch"], writeDirs: [join(dir, "link"), own] }).allow), [`Read(/${mine}/**)`]);
  // A path with what a rule takes as a pattern: no rule (it would open more than the folder).
  for (const name of ["a*b", "a?b", "a[1]", "a]b"]) {
    const d = join(dir, name, "市場");
    mkdirSync(d, { recursive: true });
    assert.deepEqual(reads(launch({ allow: ["WebSearch"], writeDirs: [d, own] }).allow), [], name);
  }
  // Not a post (a manager with its office's documents, a worker): as before.
  assert.deepEqual(reads(launch({ readOnly: true, writeDirs: [mine], office: { ...office, role: "manager" } }).allow), []);
  assert.deepEqual(reads(launch({ office: { ...office, role: "worker" } }).allow), []);
});

test("with folders of its own, a post's holder starts without the rules that write everywhere; they stay as the user wrote them, said to do nothing; without such folders nothing is taken out", async () => {
  const dir = tmp("atrium-docs-unscoped-"), docs = join(dir, "docs"), mine = join(docs, "市場"), own = join(dir, "post");
  for (const d of [mine, own]) mkdirSync(d, { recursive: true });
  const allowOf = (o: StartOptions) => { const args = vendorArgs("claude", tmp("atrium-docs-unscoped-launch-"), o); return JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8")).permissions.allow as string[]; };
  for (const r of ["Write", "Edit", "MultiEdit", "NotebookEdit", " Write ", "Write(*)", "Edit(**)", "Write()"]) assert.ok(unscopedWrite(r), `${r} writes everywhere`);
  for (const r of [`Edit(/${own}/**)`, "Write(//tmp/x/**)", "Edit(~/notes/*)", "Write(./a.md)", "Bash(python3 *)", "Bash(echo > Write)", "WebSearch", "Read", "WriteFile", "mcp__x__Write"]) assert.ok(!unscopedWrite(r), `${r} is kept`);
  const scoped = [`Edit(/${own}/**)`, `Write(/${own}/**)`], kept = ["WebSearch", "WebFetch", "Bash(curl *)", "Bash(python3 *)", "Edit(//tmp/x/**)"], user = [...kept.slice(0, 4), "Write", "Edit", "MultiEdit", "NotebookEdit", "Write(*)", kept[4]];
  const base = { cwd: own, office: { ...office, role: "post" as const } };
  assert.deepEqual(allowOf({ ...base, allow: [...scoped, ...user], writeDirs: [mine, own] }), ["mcp__office", "mcp__office__*", `Read(/${realpathSync(mine)}/**)`, ...scoped, ...kept], "only the rules that write everywhere are gone, the rest in the order they were");
  // No folder of its own (an office whose name makes none): what the user allowed is all there, as before.
  assert.deepEqual(allowOf({ ...base, allow: [...scoped, ...user] }), ["mcp__office", "mcp__office__*", ...scoped, ...user]);
  assert.deepEqual(allowOf({ ...base, allow: user, writeDirs: [] }), ["mcp__office", "mcp__office__*", ...user]);
  // A worker: no folders, no list from the user, its allow as it was.
  assert.deepEqual(allowOf({ cwd: own, office: { ...office, role: "worker" as const } }), ["mcp__office", "mcp__office__*"]);

  // In the hub: the post keeps what the user wrote, in the store too; only its holder's settings are without them.
  const projects = join(dir, "p"), file = join(dir, "atrium.sqlite"), store = new Store(file), adapters: Fake[] = [];
  mkdirSync(projects);
  const hub = new Hub({ store, projectsRoot: projects, postsRoot: join(dir, "posts"), docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.createPost(desk.id, "市場", "每天整理台股和美股的市場脈動。");
  const wrote = ["WebSearch", "Bash(python3 *)", "Write", "Edit"];
  hub.saveOffice({ id: hub.offices.find((o) => o.name === "市場")!.id, allow: wrote });
  hub.saveOffice({ name: "市*", standing: true, goal: "x", allow: wrote });
  await hub.giveToPost(desk.id, "市場", "現在執行一次試試");
  await tick();
  const started = adapters.at(-1)!.started!, post = () => hub.offices.find((o) => o.name === "市場")!;
  assert.deepEqual(started.writeDirs, [mine, hub.managerOf(post().id)!.cwd]);
  assert.deepEqual(allowOf(started).filter((r) => !r.startsWith("mcp__office") && !r.includes(started.writeDirs![1])), [`Read(/${realpathSync(mine)}/**)`, "WebSearch", "Bash(python3 *)"], "its holder: its own documents to read, Bash(python3 *) as it was, no Write or Edit everywhere");
  assert.deepEqual(allowOf(started).filter((r) => /^(Edit|Write)\(/.test(r)), [`Edit(/${started.writeDirs![1]}/**)`, `Write(/${started.writeDirs![1]}/**)`], "its post's own folder, by its rules as before");
  for (const p of [join(mine, "market.html"), join(started.writeDirs![1], "reported.md")]) assert.ok(allowed(started.writeDirs!, p), `the hook still lets it write ${p}`);
  assert.deepEqual(post().allow, wrote, "the post is as the user wrote it");
  assert.deepEqual(post().allowIdle, ["Write", "Edit"], "and the page is told which of it does nothing");
  // The post's page says so beside the list, in the user's words.
  assert.match(readFileSync(new URL("../src/hub/ui/offices.js", import.meta.url), "utf8"), /o\.allowIdle\?\.length \? h\("div", \{ class: "note", "data-allow-idle": o\.id \}, `\$\{o\.allowIdle\.join\("、"\)\}：已限定寫入資料夾，/);
  assert.equal(hub.offices.find((o) => o.name === "市*")!.allowIdle, undefined, "a post with no documents folder: its holder gets no folders, so its rules all hold");
  assert.ok(hub.offices.filter((o) => !o.standing).every((o) => !("allowIdle" in o)));
  store.close();
  const again = new Store(file);
  assert.deepEqual((again.get("offices") as { name: string; allow?: string[]; allowIdle?: string[] }[]).filter((o) => o.name.startsWith("市")).map((o) => [o.allow, "allowIdle" in o]), [[wrote, false], [wrote, false]], "kept as written, nothing of this saved");
  again.close();
});

test("a post's sandbox: off unless the user turns it on, then its holder's commands write only in its folders and reach only the hosts named; never for another platform, never outside it", async () => {
  const dir = tmp("atrium-docs-sandbox-"), projects = join(dir, "p"), real = join(dir, "real-docs"), docs = join(dir, "docs"), file = join(dir, "atrium.sqlite"), store = new Store(file), adapters: Fake[] = [];
  mkdirSync(join(projects, "shop"), { recursive: true });
  mkdirSync(real);
  symlinkSync(real, docs); // the documents folder as the user may have it: a link
  const hub = new Hub({ store, projectsRoot: projects, postsRoot: join(dir, "posts"), docsRoot: docs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const settingsOf = (o: StartOptions, platform: Platform = "claude") => { const args = vendorArgs(platform, tmp("atrium-docs-sandbox-launch-"), o); return JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8")); };
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  hub.saveOffice({ name: "商店", projects: ["shop"] });
  await hub.hire({ platform: "claude", role: "manager", name: "Lee", office: "商店" });
  await hub.hire({ platform: "claude", cwd: join(projects, "shop"), name: "Wu" });
  hub.createPost(desk.id, "市場", "每天整理台股和美股的市場脈動。");
  const post = () => hub.offices.find((o) => o.name === "市場")!, id = post().id;
  hub.saveOffice({ id, allow: ["WebSearch", "Bash(python3 *)"] });
  const holderOf = async () => { await hub.giveToPost(desk.id, "市場", "現在執行一次試試"); await tick(); const e = hub.managerOf(id)!, started = adapters.at(-1)!.started!; await hub.fire(e.id); return started; };

  // Off: nobody's settings hold a sandbox, the post's holder's neither. They are as they were.
  assert.deepEqual([post().sandbox, post().sandboxDomains], [undefined, undefined], "a post is made with it off");
  const before = await holderOf();
  assert.equal(before.sandbox, undefined);
  for (const o of [...adapters.slice(0, 3).map((a) => a.started!), before]) assert.ok(!("sandbox" in settingsOf(o)), "no sandbox in the settings");
  assert.deepEqual(Object.keys(settingsOf(before)).sort(), ["hooks", "permissions", "promptSuggestionEnabled", "skillOverrides"]);

  // On, with the hosts its commands may reach: kept on the post, lower case, each once.
  hub.saveOffice({ id, sandbox: true, sandboxDomains: [" News.Example.com ", "api.example.org", "news.example.com", ""] });
  assert.deepEqual([post().sandbox, post().sandboxDomains], [true, ["news.example.com", "api.example.org"]]);
  const on = await holderOf(), own = on.writeDirs![1];
  assert.deepEqual(on.sandbox, { domains: ["news.example.com", "api.example.org"] });
  assert.deepEqual(settingsOf(on).sandbox, {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false,
    // Its documents folder and its post's own, as the file system names them (the link followed); it works in the second, so no folder is refused by name.
    filesystem: { allowWrite: [join(realpathSync(real), "市場"), realpathSync(own)] },
    network: { allowedDomains: ["news.example.com", "api.example.org"] },
  });
  assert.equal(on.cwd, own);
  assert.deepEqual(settingsOf(on).permissions.allow.filter((r: string) => r.startsWith("Bash")), ["Bash(python3 *)"], "what it may run is as the user allowed it: the sandbox allows no command by itself");
  assert.equal(settingsOf(on).hooks.PreToolUse[0].hooks[0].onFailure, "block", "the hook still decides its file tools");
  // No host named: none reached.
  hub.saveOffice({ id, sandboxDomains: [] });
  assert.equal(post().sandboxDomains, undefined);
  assert.deepEqual(settingsOf(await holderOf()).sandbox.network, { allowedDomains: [] });

  // The settings by themselves: a folder it works in that is none of its own is refused by name; a folder that is not there, or whose path a pattern could be made of, is left out; a host that is no plain name too.
  const mine = join(dir, "mine"), odd = join(dir, "od*d"), elsewhere = join(dir, "elsewhere");
  for (const d of [mine, odd, elsewhere]) mkdirSync(d);
  const made = settingsOf({ cwd: elsewhere, allow: ["Bash(python3 *)"], writeDirs: [mine, odd, join(dir, "gone"), mine], sandbox: { domains: ["a.example.com", "*.example.com", "a.example.com", "b example.com"] }, office: { ...office, role: "post" } }).sandbox;
  assert.deepEqual(made.filesystem, { allowWrite: [realpathSync(mine)], denyWrite: [realpathSync(elsewhere)] });
  assert.deepEqual(made.network, { allowedDomains: ["a.example.com"] });
  assert.deepEqual([made.allowUnsandboxedCommands, made.failIfUnavailable, made.enabled], [false, true, true]);
  mkdirSync(join(mine, "deep"));
  assert.deepEqual(settingsOf({ cwd: join(mine, "deep"), writeDirs: [mine], sandbox: { domains: [] }, office: { ...office, role: "post" } }).sandbox.filesystem, { allowWrite: [realpathSync(mine)] }, "inside one of its own");

  // Another platform's holder is started as before: the hub tells its CLI of no sandbox.
  hub.saveOffice({ id, lead: { platform: "codex" } });
  const codex = await holderOf();
  assert.deepEqual([adapters.at(-1)!.platform, codex.sandbox], ["codex", undefined]);
  assert.equal(post().sandbox, true, "the post keeps what the user chose");

  // What is no plain host name is refused, and said in Chinese; nothing of it is kept.
  const I18N = new Function(`${readFileSync(new URL("../src/hub/i18n.js", import.meta.url), "utf8")}; return I18N;`)() as { lang: string; tr(s: string): string };
  I18N.lang = "zh-TW";
  const said = (f: () => unknown) => { try { f(); } catch (e) { return (e as Error).message; } return assert.fail("was not refused"); };
  for (const bad of ["*.example.com", "*", "exa mple.com", "example.com evil.com", "exa\tmple.com", "example.com\n", "example\u0007.com", "example.com\u0000", "example.com/path", "http://example.com", "example.com:443", "localhost", "10.0.0.1", "-a.example.com", "a..example.com", "例子.com", "a_b.example.com", "[x].example.com", "{a,b}.example.com", "?.example.com"]) {
    const m = said(() => hub.saveOffice({ id, sandboxDomains: ["ok.example.com", bad] }));
    assert.match(m, /^not a plain host name: /, JSON.stringify(bad));
    assert.doesNotMatch(m, /\p{Cc}/u, "no control character is said back");
    assert.match(I18N.tr(m), /^這不是一般的主機名稱：.*不能有萬用字元、空白或控制字元/s, JSON.stringify(bad));
  }
  assert.equal(post().sandboxDomains, undefined, "nothing of a refused list is kept");
  for (const good of ["example.com", "news.example.co.uk", "a-b.example.com", "x1.example.io", "EXAMPLE.com"]) { hub.saveOffice({ id, sandboxDomains: [good] }); assert.deepEqual(post().sandboxDomains, [good.toLowerCase()]); assert.ok(plainHost(good.toLowerCase())); }
  for (const [f, zh] of [
    [() => hub.saveOffice({ id, sandboxDomains: Array.from({ length: 41 }, (_, i) => `h${i}.example.com`) }), /最多列 40 個網域/],
    [() => hub.saveOffice({ id, sandboxDomains: "example.com" as any }), /一串主機名稱/],
    [() => hub.saveOffice({ id, sandbox: "yes" as any }), /只能是開或關/],
    [() => hub.saveOffice({ id: "main", sandbox: true }), /只有職務/],
    [() => hub.saveOffice({ id: hub.offices.find((o) => o.name === "商店")!.id, sandboxDomains: ["example.com"] }), /只有職務/],
  ] as const) assert.match(I18N.tr(said(f)), zh);
  hub.saveOffice({ id, sandbox: false });
  assert.equal(post().sandbox, undefined, "off is kept as nothing");
  hub.saveOffice({ id, sandbox: true });

  // Over HTTP: who is not signed in is refused (401), what came through a tunnel or proxy too (403); signed in on this computer it is kept, and a refusal says why.
  const login = new Login(join(dir, "login.json")), hosts = new Set<string>(), opened: string[] = [];
  const server = createHubHttpServer({ hub, login, uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts, hubUrl: "http://127.0.0.1:0", openHere: (url) => void opened.push(url) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const ask = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    const turnOff = { id, sandbox: false, sandboxDomains: ["evil.example.com"] };
    const out = await ask("/api/offices", turnOff);
    assert.deepEqual([out.status, (await out.json() as any).why], [401, "here"], "not signed in");
    await ask("/api/login/here", {});
    const code = /#here=([\w-]+)$/.exec(opened[0] ?? "")?.[1] ?? assert.fail("no code");
    const cookie = ((await ask("/api/login/here/use", { code })).headers.get("set-cookie") ?? "").split(";")[0];
    assert.match(cookie, /^atrium_here_\d+=/);
    for (const via of [{ "x-forwarded-for": "203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-proto": "https" }, { "x-forwarded-host": "office.example" }]) {
      const r = await ask("/api/offices", turnOff, { cookie, ...via });
      assert.deepEqual([r.status, (await r.json() as any).why], [403, "proxy"], JSON.stringify(via));
    }
    assert.deepEqual([post().sandbox, post().sandboxDomains], [true, ["example.com"]], "nothing changed for any of them");
    const bad = await ask("/api/offices", { id, sandboxDomains: ["*.example.com"] }, { cookie });
    assert.equal(bad.status, 400);
    assert.match(I18N.tr((await bad.json() as any).error), /這不是一般的主機名稱：\*\.example\.com/);
    const ok = await ask("/api/offices", { id, sandbox: false, sandboxDomains: ["finance.example.com"] }, { cookie });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json() as any).offices.filter((o: any) => o.id === id).map((o: any) => [o.sandbox, o.sandboxDomains]), [[undefined, ["finance.example.com"]]]);
  } finally { await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }); }
  store.close();
  const again = new Store(file);
  assert.deepEqual((again.get("offices") as { id: string; sandbox?: boolean; sandboxDomains?: string[] }[]).filter((o) => o.id === id).map((o) => [o.sandbox, o.sandboxDomains]), [[undefined, ["finance.example.com"]]], "kept on the post itself");
  again.close();
});

test("a refused write proposes its folder, never the tool everywhere; such a rule may name a folder in any script", () => {
  assert.deepEqual(rulesFor({ tool: "Write", input: { file_path: "/Users/u/Atrium/docs/市場/market.html", content: "x" } }), { rules: ["Edit(//Users/u/Atrium/docs/市場/**)"], shaped: false, show: "Write /Users/u/Atrium/docs/市場/market.html" });
  assert.deepEqual(rulesFor({ tool: "Edit", input: { file_path: "/a/b/../c/x.md" } }).rules, ["Edit(//a/c/**)"]);
  assert.deepEqual(rulesFor({ tool: "Write", input: {} }).rules, ["Write"], "with no path it is the tool, for the user to judge");
  const hub = new Hub({ store: new Store(":memory:"), postsRoot: tmp("atrium-docs-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  const post = hub.saveOffice({ name: "市場", standing: true, goal: "x" });
  assert.deepEqual(hub.saveOffice({ id: post.id, allow: ["Edit(//Users/u/Atrium/docs/市場/**)"] }).allow, ["Edit(//Users/u/Atrium/docs/市場/**)"]);
  assert.throws(() => hub.saveOffice({ id: post.id, allow: ["Edit(//x/**); rm -rf /"] }), /not a tool name/);
});

test("an office whose name, or a documents folder whose path, holds a character a rule takes as a pattern gets no folder; and were it given one, it writes there only", async () => {
  // Were such a name in a rule (a gitignore pattern), Edit(//…/docs/**/**) would write the whole
  // documents folder, Edit(//…/docs/市*/**) the office 市場's. No rule names a folder now: the hook
  // decides; these names are still refused a folder, a guard behind it.
  const PATTERNS = ["**", "市*", "a?", "[市]場", "{a,b}", "!x", "#x", "a\\b", "(x)", "a)b", "x\ny"];
  const root = tmp("atrium-docs-glob-");
  for (const name of PATTERNS) assert.equal(ownFolder(root, name), undefined, JSON.stringify(name));
  assert.equal(ownFolder(root, "市場"), join(root, "市場"), "a plain name in any script still has its folder");
  assert.deepEqual(readdirSync(root), ["市場"], "nothing is made for a name that is refused");
  // The documents folder itself: as it is named, and as it really is behind a link.
  const odd = join(tmp("atrium-docs-glob-root-"), "do*cs");
  mkdirSync(odd);
  assert.equal(ownFolder(odd, "市場"), undefined);
  const link = join(tmp("atrium-docs-glob-link-"), "docs");
  symlinkSync(odd, link);
  assert.equal(ownFolder(link, "市場"), undefined, "a plain name leading to a path with a pattern in it");

  // Where the agent is started: no rule names a folder, whatever the folder is called; the hook decides by it.
  const dir = tmp("atrium-docs-glob-args-"), docs = join(dir, "docs");
  for (const name of [...PATTERNS.filter((n) => !n.includes("/") && !n.includes("\0")), "市場"]) {
    mkdirSync(join(docs, name), { recursive: true });
    for (const role of ["manager", "post"] as const) {
      const args = vendorArgs("claude", tmp("atrium-docs-glob-agent-"), { cwd: dir, readOnly: role === "manager", writeDirs: [join(docs, name)], office: { ...office, role } });
      const { permissions } = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
      assert.deepEqual(permissions.allow.filter((r: string) => /^(Edit|Write|NotebookEdit|MultiEdit)\b/.test(r)), [], `${role}: ${JSON.stringify(name)}: no rule`);
      const { dirs } = hookOf(args);
      assert.ok(allowed(dirs, join(docs, name, "x.html")), `${role}: ${JSON.stringify(name)}: its own folder`);
      if (name !== "市場") assert.ok(!allowed(dirs, join(docs, "市場", "x.html")), `${role}: ${JSON.stringify(name)}: not 市場's`);
      assert.ok(!allowed(dirs, join(docs, "x.html")), `${role}: ${JSON.stringify(name)}: not the documents folder`);
    }
  }

  // In the office: a lead of the office named ** writes nowhere; the lead of 市場 still does.
  const hubDocs = join(dir, "hub-docs"), adapters: Fake[] = [];
  for (const p of ["shop", "mart"]) mkdirSync(join(dir, "projects", p), { recursive: true });
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: join(dir, "projects"), docsRoot: hubDocs, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  hub.saveOffice({ name: "**", projects: ["shop"] });
  hub.saveOffice({ name: "市場", projects: ["mart"] });
  const star = await hub.hire({ platform: "claude", role: "manager", name: "Star", office: "**" });
  const plain = await hub.hire({ platform: "claude", role: "manager", name: "Lee", office: "市場" });
  assert.equal(adapters[0].started!.writeDirs, undefined);
  assert.deepEqual(adapters[1].started!.writeDirs, [join(hubDocs, "市場")]);
  assert.doesNotMatch(hub.readSkill("write-doc", undefined, star.id), /## Yours/);
  assert.match(hub.readSkill("write-doc", undefined, plain.id), /## Yours/);
  assert.ok(!existsSync(join(hubDocs, "**")));
});
