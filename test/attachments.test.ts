// Attachment briefings, full inheritance chain across desk/team/post/meeting/plan/referral,
// restart persistence + snapshot stripping, sweep cleanup, and per-platform read-only permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { vendorArgs } from "../src/adapters/launch.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
  finish() { this.events.emit({ type: "done", stopReason: "end_turn" }); this.events.emit({ type: "status", status: "idle" }); }
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function streamOf(buf: Buffer) {
  return (async function* () { yield buf; })();
}

function makeOffice(dbFile?: string) {
  const dataDir = tmp("atrium-att-data-");
  const projectsRoot = tmp("atrium-att-proj-");
  const postsRoot = tmp("atrium-att-posts-");
  mkdirSync(join(projectsRoot, "shop"), { recursive: true });
  mkdirSync(join(projectsRoot, "docs"), { recursive: true });
  const store = new Store(dbFile ?? join(dataDir, "atrium.sqlite"));
  const uploadsDir = join(dataDir, "uploads");
  const uploads = new Uploads({ dir: uploadsDir, store });
  const adapters = new Map<string, FakeAdapter>();
  const allAdapters: FakeAdapter[] = [];
  const hub = new Hub({
    store,
    uploads,
    projectsRoot,
    postsRoot,
    hubUrl: "http://127.0.0.1:0",
    officeScript: "/dev/null",
    createAdapter: (p) => {
      const a = new FakeAdapter(p);
      allAdapters.push(a);
      const origStart = a.start.bind(a);
      a.start = async (o) => {
        adapters.set(o.office.agentId, a);
        return origStart(o);
      };
      return a;
    },
  });
  hub.updateSettings({ taskTimeoutMin: 0 });
  return { hub, store, uploads, uploadsDir, adapters, allAdapters, dataDir, projectsRoot, postsRoot };
}

test("briefing includes filename/mime/size/disk path while keeping Task.body clean and pure-attachment title", async () => {
  const env = makeOffice();
  try {
    const desk = await env.hub.hire({ platform: "claude", role: "desk" });
    const png = await env.uploads.saveStream(await streamOf(PNG_BYTES), "error-screen.png");
    const txt = await env.uploads.saveStream(await streamOf(Buffer.from("line1\nline2\n", "utf8")), "trace.txt");

    // Verify spawn passed uploads dir in readDirs
    const deskAdapter = env.adapters.get(desk.id)!;
    assert.deepEqual(deskAdapter.started?.readDirs, [env.uploadsDir]);

    // User request with text + attachments
    const t1 = env.hub.instruct("幫我看一下這個問題", undefined, false, [png.id, txt.id]);
    assert.equal(t1.body, "# Request from the user\n幫我看一下這個問題");
    assert.equal(t1.attachments?.length, 2);
    const pngPath = t1.attachments![0].path;
    const txtPath = t1.attachments![1].path;
    assert.ok(existsSync(pngPath));
    assert.ok(existsSync(txtPath));

    const briefing = deskAdapter.prompts.at(-1)!;
    assert.ok(briefing.includes("error-screen.png"));
    assert.ok(briefing.includes("image/png"));
    assert.ok(briefing.includes(`${PNG_BYTES.length} B`));
    assert.ok(briefing.includes(pngPath));
    assert.ok(briefing.includes("trace.txt"));
    assert.ok(briefing.includes("text/plain"));
    assert.ok(briefing.includes(txtPath));
    assert.match(briefing, /file-reading tool/i);

    deskAdapter.finish();

    // Pure-attachment request: title = first filename, body keeps marker + newline
    const only = await env.uploads.saveStream(await streamOf(PNG_BYTES), "設計稿.png");
    const t2 = env.hub.instruct("", undefined, false, [only.id]);
    assert.equal(t2.title, "設計稿.png");
    assert.equal(t2.body, "# Request from the user\n");
    const b2 = deskAdapter.prompts.at(-1)!;
    assert.ok(b2.includes(t2.attachments![0].path));
  } finally {
    env.store.close();
  }
});

test("attachments propagate automatically across desk -> team/post -> assignTask / meeting / plan(work+check) / referral even when text is rewritten", async () => {
  const env = makeOffice();
  try {
    const desk = await env.hub.hire({ platform: "claude", role: "desk" });
    env.hub.saveOffice({ name: "mail", goal: "handle mail", standing: true });
    env.hub.saveOffice({ name: "docs-team", projects: [join(env.projectsRoot, "docs")] });

    const up = await env.uploads.saveStream(await streamOf(PNG_BYTES), "spec-mockup.png");
    const req = env.hub.instruct("看圖修版面", undefined, false, [up.id]);
    const absPath = req.attachments![0].path;
    assert.ok(existsSync(absPath));

    // 1. Desk rewrites request completely and hands to team AND to post
    const teamRes = await env.hub.giveToTeam(desk.id, "shop", "調整結帳頁按鈕樣式（未提及附件）");
    assert.match(teamRes, /Given to the team/);
    const shopOffice = env.hub.offices.find((o) => o.projects.includes(join(env.projectsRoot, "shop")))!;
    const lead = env.hub.managerOf(shopOffice.id)!;
    const leadAdapter = env.adapters.get(lead.id)!;
    assert.ok(leadAdapter.prompts.at(-1)!.includes(absPath), "team lead must receive attachment path even after desk rewrote text");

    const postRes = await env.hub.giveToPost(desk.id, "mail", "整理給客戶的回覆（未提及附件）");
    assert.match(postRes, /Given to the post/);
    const mailOffice = env.hub.offices.find((o) => o.name === "mail")!;
    const postHolder = env.hub.managerOf(mailOffice.id)!;
    const postAdapter = env.adapters.get(postHolder.id)!;
    assert.ok(postAdapter.prompts.at(-1)!.includes(absPath), "post holder must receive attachment path");

    // 2. Team lead hires two workers and calls assign_task. Their names are none the office gives out by itself:
    // the desk, the lead and the post's holder were named at random, and a name is given out only once.
    const hireA = await env.hub.hireWorker(lead.id, "claude", "shop", "Mio", "build");
    assert.match(hireA, /Mio/);
    const hireB = await env.hub.hireWorker(lead.id, "agy", "shop", "Taro", "check");
    assert.match(hireB, /Taro/);
    const mika = env.hub.snapshot().employees.find((e) => e.name === "Mio")!;
    const ren = env.hub.snapshot().employees.find((e) => e.name === "Taro")!;
    const mikaAdapter = env.adapters.get(mika.id)!;
    const renAdapter = env.adapters.get(ren.id)!;

    const assignMsg = env.hub.assignTask(lead.id, "Mio", "直接派工", "只看這裡的文字沒有路徑");
    assert.match(assignMsg, /Assigned to Mio/);
    assert.ok(mikaAdapter.prompts.at(-1)!.includes(absPath), "direct assign_task worker must receive attachment path");
    env.hub.reportDone(mika.id, "done direct");
    mikaAdapter.finish();

    // 3. Team lead convenes a meeting -> attendees get attachments -> propose -> merge -> submit_plan -> work & check items all get attachments
    const meetMsg = env.hub.conveneMeeting(lead.id, "版面調整", "請提出實作計畫（未提及附件）");
    assert.match(meetMsg, /Meeting convened/);
    assert.ok(mikaAdapter.prompts.at(-1)!.includes(absPath), "meeting attendee Mio must receive attachment path");
    assert.ok(renAdapter.prompts.at(-1)!.includes(absPath), "meeting attendee Taro must receive attachment path");

    // End lead's original turn so "Meeting results" starts cleanly when proposals come in
    leadAdapter.finish();
    env.hub.propose(mika.id, "Mio proposal");
    mikaAdapter.finish();
    env.hub.propose(ren.id, "Taro proposal");
    renAdapter.finish();

    // Lead now holds the "Meeting results" task and calls submit_plan
    assert.ok(leadAdapter.prompts.at(-1)!.includes(absPath), "lead's Meeting results briefing must keep attachment path");
    const planMsg = env.hub.submitPlan(lead.id, "調整版面計畫", [
      { id: "w1", to: "Mio", title: "實作按鈕", body: "改 CSS", accept: ["按鈕正確"] },
      { id: "c1", to: "Taro", title: "驗收按鈕", body: "檢查結果", depends_on: ["w1"], check: true },
    ]);
    assert.match(planMsg, /Plan submitted/);
    const plan = env.hub.snapshot().plans.at(-1)!;
    env.hub.resolvePlan(plan.id, true);

    assert.ok(mikaAdapter.prompts.at(-1)!.includes(absPath), "plan work item must receive attachment path");
    env.hub.reportDone(mika.id, "work done");
    mikaAdapter.finish();

    assert.ok(renAdapter.prompts.at(-1)!.includes(absPath), "plan check item must receive attachment path");

    // 4. Referral across offices (ask_office -> resolveReferral) carries attachments
    const askMsg = env.hub.askOffice(lead.id, "docs-team", "請更新使用手冊（未提及附件）");
    assert.match(askMsg, /asked whether docs-team/);
    const ref = env.hub.referrals.at(-1)!;
    assert.equal(ref.attachments?.[0].path, absPath);
    await env.hub.resolveReferral(ref.id, true);
    const docsOffice = env.hub.offices.find((o) => o.name === "docs-team")!;
    const docsLead = env.hub.managerOf(docsOffice.id)!;
    const docsAdapter = env.adapters.get(docsLead.id)!;
    assert.ok(docsAdapter.prompts.at(-1)!.includes(absPath), "referred office lead must receive attachment path");
  } finally {
    env.store.close();
  }
});

test("attachments survive hub restart, snapshot strips local path, and sweep triggers throttled cleanup", async () => {
  const dataDir = tmp("atrium-restart-data-");
  const dbFile = join(dataDir, "atrium.sqlite");
  const uploadsDir = join(dataDir, "uploads");
  const projectsRoot = tmp("atrium-restart-proj-");
  const postsRoot = tmp("atrium-restart-posts-");
  mkdirSync(join(projectsRoot, "app"), { recursive: true });

  const now = 1_700_000_000_000;
  let taskId: string;
  let orphanId: string;
  let keptId: string;
  let keptPath: string;

  {
    const store = new Store(dbFile);
    const uploads = new Uploads({ dir: uploadsDir, store, now: () => now });
    const hub = new Hub({
      store, uploads, projectsRoot, postsRoot, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
      createAdapter: (p) => new FakeAdapter(p),
    });
    await hub.hire({ platform: "claude", role: "manager" });
    const kept = await uploads.saveStream(await streamOf(PNG_BYTES), "keep.png");
    const orphan = await uploads.saveStream(await streamOf(Buffer.from("orphan", "utf8")), "orphan.txt");
    keptId = kept.id;
    orphanId = orphan.id;
    const t = hub.instruct("保留這張圖", undefined, false, [kept.id]);
    taskId = t.id;
    keptPath = t.attachments![0].path;
    store.close();
  }

  // Reopen fresh Store + Uploads + Hub
  {
    const store = new Store(dbFile);
    const uploads = new Uploads({ dir: uploadsDir, store });
    const hub = new Hub({
      store, uploads, projectsRoot, postsRoot, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
      createAdapter: (p) => new FakeAdapter(p),
    });
    const snap = hub.snapshot();
    const task = snap.tasks.find((t) => t.id === taskId)!;
    assert.ok(task, "task must survive restart");
    assert.deepEqual(task.attachments, [{ id: keptId, name: "keep.png", mime: "image/png", size: PNG_BYTES.length }]);
    assert.equal("path" in task.attachments![0], false, "snapshot must never expose host path");

    // Sweep after 25 hours removes orphan but keeps active task's attachment
    hub.sweep(now + 25 * 3600_000);
    assert.equal(uploads.resolve(orphanId), undefined, "orphan upload must be cleaned up by sweep");
    assert.ok(uploads.resolve(keptId), "active task upload must be kept by sweep");
    assert.ok(existsSync(keptPath));
    store.close();
  }
});

test("vendorArgs grants read-only access to uploads dir for Claude (worker/plan/dontAsk) and Antigravity without granting writes", () => {
  const uploadsDir = resolve(tmp("atrium-vendor-uploads-"));
  const cwd = tmp("atrium-vendor-cwd-");
  const office = { script: "/tmp/office-mcp.ts", hubUrl: "http://127.0.0.1:4800", agentId: "a1", role: "worker" as const };
  const expectedReadRule = `Read(/${uploadsDir}/**)`;

  // 1. Claude worker
  {
    const dir = tmp("atrium-launch-claude-w-");
    const args = vendorArgs("claude", dir, { cwd, office, readDirs: [uploadsDir] });
    const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    const allow: string[] = settings.permissions.allow;
    assert.ok(allow.includes(expectedReadRule));
    assert.ok(!allow.some((r) => (r.startsWith("Edit(") || r.startsWith("Write(")) && r.includes(uploadsDir)));
    const allowedTools = args[args.indexOf("--allowedTools") + 1].split(",");
    assert.ok(allowedTools.includes(expectedReadRule));
  }

  // 2. Claude read-only manager / desk (dontAsk, every write refused)
  {
    const dir = tmp("atrium-launch-claude-m-");
    const args = vendorArgs("claude", dir, { cwd, office: { ...office, role: "desk" }, readOnly: true, readDirs: [uploadsDir] });
    assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
    const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    assert.ok(settings.permissions.allow.includes(expectedReadRule));
    assert.ok(["Edit", "Write", "NotebookEdit"].every((t) => settings.permissions.deny.includes(t)));
    assert.ok(!settings.permissions.allow.some((r: string) => (r.startsWith("Edit(") || r.startsWith("Write(")) && r.includes(uploadsDir)));
    assert.ok(args[args.indexOf("--allowedTools") + 1].split(",").includes(expectedReadRule));
  }

  // 3. Claude post (dontAsk mode)
  {
    const dir = tmp("atrium-launch-claude-p-");
    const args = vendorArgs("claude", dir, {
      cwd,
      office: { ...office, role: "post" },
      allow: [`Edit(/${cwd}/**)`, `Write(/${cwd}/**)`, "WebSearch"],
      readDirs: [uploadsDir],
    });
    assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
    const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    assert.ok(settings.permissions.allow.includes(expectedReadRule));
    assert.ok(!settings.permissions.allow.some((r: string) => (r.startsWith("Edit(") || r.startsWith("Write(")) && r.includes(uploadsDir)));
    assert.ok(args[args.indexOf("--allowedTools") + 1].split(",").includes(expectedReadRule));
  }

  // 4. Antigravity worker & read-only manager
  {
    const dir = tmp("atrium-launch-agy-w-");
    const args = vendorArgs("agy", dir, { cwd, office, readDirs: [uploadsDir] });
    assert.ok(!args.includes("--add-dir"), "agy must not pass --add-dir");
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
    assert.ok(!settings.trustedWorkspaces.includes(uploadsDir), "uploads must not be added to trustedWorkspaces");
    assert.ok(settings.permissions.allow.includes(`read_file(${uploadsDir})`));
    assert.deepEqual(settings.permissions.deny, [`write_file(${uploadsDir})`]);
  }
  {
    const dir = tmp("atrium-launch-agy-m-");
    const args = vendorArgs("agy", dir, { cwd, office: { ...office, role: "manager" }, readOnly: true, readDirs: [uploadsDir] });
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
    assert.ok(!settings.trustedWorkspaces.includes(uploadsDir), "uploads must not be added to trustedWorkspaces");
    assert.ok(settings.permissions.allow.includes(`read_file(${uploadsDir})`));
    assert.deepEqual(settings.permissions.deny, ["write_file(*)", "command(*)"]);
  }

  // 5. Codex must NOT pass --add-dir (which grants write access)
  {
    const dir = tmp("atrium-launch-codex-");
    const args = vendorArgs("codex", dir, { cwd, office, readDirs: [uploadsDir] });
    assert.ok(!args.includes("--add-dir"));
    assert.ok(!args.some((a) => a.includes(uploadsDir)));
  }

  // 6. Pi read-only keeps read tools only
  {
    const dir = tmp("atrium-launch-pi-");
    const args = vendorArgs("pi", dir, { cwd, office: { ...office, role: "manager" }, readOnly: true, readDirs: [uploadsDir] });
    assert.equal(args[args.indexOf("--tools") + 1], "read,grep,find,ls,mcp__office__*");
  }
});
