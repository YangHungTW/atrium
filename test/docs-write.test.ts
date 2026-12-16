// Who writes the documents of write-doc: the front desk, a lead and a post's holder each write in
// their office's own folder of the user's documents folder (~/Atrium/docs/<office>/), made for
// them before they start, and nowhere else; share_doc finds a document there by the same name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { ownFolder } from "../src/hub/docs.ts";
import { rulesFor } from "../src/hub/refused.ts";
import { READ_ONLY_DENY, vendorArgs } from "../src/adapters/launch.ts";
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

/** The folders Claude Code's rules let the file tools write in: Edit(//dir/**) (which Write goes by too) and Write(//dir/**). */
const writable = (allow: string[]) => allow.flatMap((r) => /^(?:Edit|Write)\(\/(\/.*)\/\*\*\)$/.exec(r)?.[1] ?? (/^(Edit|Write|NotebookEdit)$/.test(r) ? ["*"] : []));
/** Whether a path, as Claude Code resolves it (.. taken away), lies in one of those folders. */
const may = (dirs: string[], file: string) => dirs.some((d) => d === "*" || resolve(file).startsWith(d + sep));

test("a read-only agent with a folder of its own writes there by Edit and Write, and nowhere else; no command that writes is given back", () => {
  const dir = tmp("atrium-docs-write-"), docs = join(dir, "docs"), mine = join(docs, "市場"), project = join(dir, "p");
  for (const d of [mine, join(docs, "其他"), project]) mkdirSync(d, { recursive: true });
  symlinkSync(project, join(mine, "out"));
  for (const role of ["manager", "desk"] as const) {
    const args = vendorArgs("claude", join(dir, role), { cwd: project, readOnly: true, writeDirs: [mine], office: { ...office, role } });
    assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk", `${role}: what is not allowed is refused, not asked`);
    const off = args[args.indexOf("--disallowedTools") + 1].split(",");
    assert.ok(!off.includes("Write") && !off.includes("Edit"), `${role}: Write and Edit are given, for its folder`);
    for (const t of ["NotebookEdit", "EnterPlanMode", "ExitPlanMode", "AskUserQuestion", "Agent", "Task"]) assert.ok(off.includes(t), `${role}: ${t} is still not given`);
    const { permissions } = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    // Claude Code goes by Edit(path) for every file tool that writes; Write(path) it does not match.
    assert.deepEqual(permissions.allow.filter((r: string) => /^(Edit|Write|NotebookEdit)\b/.test(r)), [`Edit(/${mine}/**)`]);
    assert.deepEqual(permissions.deny, READ_ONLY_DENY.filter((r) => r !== "Edit" && r !== "Write"));
    for (const r of ["NotebookEdit", "Bash(rm:*)", "Bash(mv:*)", "Bash(cp:*)", "Bash(tee:*)", "Bash(touch:*)", "Bash(mkdir:*)", "Bash(git commit:*)", "Bash(git push:*)"]) assert.ok(permissions.deny.includes(r), `${role}: ${r} still refused`);
    assert.ok(!permissions.allow.some((r: string) => r.startsWith("Bash")), `${role}: no command is allowed`);
    const can = writable(permissions.allow);
    assert.ok(may(can, join(mine, "market-2026-12-16.html")), "its own folder");
    assert.ok(may(can, join(mine, "sub", "x.md")), "and folders in it");
    for (const p of [join(docs, "x.html"), join(docs, "其他", "x.html"), join(mine, "..", "其他", "x.html"), join(mine, "..", "x.html"), join(project, "x.html"), docs, `${mine}-2/x.html`])
      assert.ok(!may(can, p), `${role}: not ${p}`);
  }
  // Without a folder of its own, a read-only agent is as it was: no file tool that writes at all.
  const none = vendorArgs("claude", join(dir, "plain"), { cwd: project, readOnly: true, office });
  assert.ok(["Edit", "Write", "NotebookEdit"].every((t) => none[none.indexOf("--disallowedTools") + 1].split(",").includes(t)));
  assert.deepEqual(JSON.parse(readFileSync(none[none.indexOf("--settings") + 1], "utf8")).permissions.deny, READ_ONLY_DENY);
  // A post's holder: its own folder and the documents one, still in dontAsk, and no deny of the tools it needs.
  const post = vendorArgs("claude", join(dir, "post"), { cwd: project, allow: [`Edit(/${project}/**)`, "WebSearch"], writeDirs: [mine], office: { ...office, role: "post" } });
  assert.equal(post[post.indexOf("--permission-mode") + 1], "dontAsk");
  const postAllow: string[] = JSON.parse(readFileSync(post[post.indexOf("--settings") + 1], "utf8")).permissions.allow;
  assert.ok(postAllow.includes(`Edit(/${mine}/**)`));
  assert.ok(!may(writable(postAllow), join(docs, "其他", "x.html")), "not another office's documents");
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
  assert.deepEqual(started.writeDirs, [mine]);
  assert.ok(lstatSync(mine).isDirectory(), "~/Atrium/docs/市場 is there before Jun writes");
  const allow: string[] = JSON.parse(readFileSync(vendorArgs("claude", tmp("atrium-docs-launch-"), started).find((a) => a.endsWith("settings.json"))!, "utf8")).permissions.allow;
  // Claude Code matches a path as written: the folder as the skill names it (through the link), and as it really is.
  assert.ok(may(writable(allow), join(mine, "market.html")) && may(writable(allow), join(real, "市場", "market.html")));
  for (const root of [docs, real])
    for (const p of [join(root, "商店", "x.html"), join(root, main, "x.html"), join(root, "x.html"), join(root, "市場", "..", "商店", "x.html"), join(projects, "shop", "x.html"), join(posts, "x.html")]) assert.ok(!may(writable(allow), p), `not ${p}`);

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

test("a refused write proposes its folder, never the tool everywhere; such a rule may name a folder in any script", () => {
  assert.deepEqual(rulesFor({ tool: "Write", input: { file_path: "/Users/u/Atrium/docs/市場/market.html", content: "x" } }), { rules: ["Edit(//Users/u/Atrium/docs/市場/**)"], shaped: false, show: "Write /Users/u/Atrium/docs/市場/market.html" });
  assert.deepEqual(rulesFor({ tool: "Edit", input: { file_path: "/a/b/../c/x.md" } }).rules, ["Edit(//a/c/**)"]);
  assert.deepEqual(rulesFor({ tool: "Write", input: {} }).rules, ["Write"], "with no path it is the tool, for the user to judge");
  const hub = new Hub({ store: new Store(":memory:"), postsRoot: tmp("atrium-docs-posts-"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => new Fake(p) });
  const post = hub.saveOffice({ name: "市場", standing: true, goal: "x" });
  assert.deepEqual(hub.saveOffice({ id: post.id, allow: ["Edit(//Users/u/Atrium/docs/市場/**)"] }).allow, ["Edit(//Users/u/Atrium/docs/市場/**)"]);
  assert.throws(() => hub.saveOffice({ id: post.id, allow: ["Edit(//x/**); rm -rf /"] }), /not a tool name/);
});

test("an office whose name, or a documents folder whose path, holds a character a rule takes as a pattern gets no folder and no rule to write by", async () => {
  // Claude Code's file rules are gitignore patterns: Edit(//…/docs/**/**) would write the whole
  // documents folder, Edit(//…/docs/市*/**) the office 市場's. Refused, not escaped.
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

  // The second guard, where the rules are made: a folder whose path, as named or as it really is, holds one gets none.
  const dir = tmp("atrium-docs-glob-args-"), docs = join(dir, "docs");
  mkdirSync(join(docs, "市場"), { recursive: true });
  mkdirSync(join(dir, "real[1]"));
  symlinkSync(join(dir, "real[1]"), join(docs, "plain"));
  const rulesOf = (writeDirs: string[], role: "manager" | "post" = "manager") => {
    const args = vendorArgs("claude", tmp("atrium-docs-glob-agent-"), { cwd: dir, readOnly: role === "manager", writeDirs, office: { ...office, role } });
    const { permissions } = JSON.parse(readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
    return { files: (permissions.allow as string[]).filter((r) => /^(Edit|Write|NotebookEdit)\b/.test(r)), off: role === "manager" ? args[args.indexOf("--disallowedTools") + 1].split(",") : [], deny: permissions.deny };
  };
  for (const name of [...PATTERNS, "plain"]) {
    for (const role of ["manager", "post"] as const) assert.deepEqual(rulesOf([join(docs, name)], role).files, [], `${role}: ${JSON.stringify(name)} gives no rule`);
    const ro = rulesOf([join(docs, name)]);
    assert.ok(["Edit", "Write", "NotebookEdit"].every((t) => ro.off.includes(t) && ro.deny.includes(t)), `${JSON.stringify(name)}: a read-only agent keeps no file tool that writes`);
  }
  assert.deepEqual(rulesOf([join(docs, "**"), join(docs, "市場")]).files, [`Edit(/${join(docs, "市場")}/**)`], "the plain one beside it is still given");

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
