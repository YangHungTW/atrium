// What one office asks another reaches the user whole: on the card that waits for them to pass it
// on (folded when long, every word there once unfolded, its lists as lists), and in the hand-offs'
// log when it went straight between trusted teams. Nothing is cut on the way.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { needs } from "../src/hub/needs.ts";
import { commitAll, git } from "../src/hub/git.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Employee, Platform, StartOptions } from "../src/core/types.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tmp } from "./repo.ts";

class Fake implements AgentAdapter {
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
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/** Ten numbered questions, each with its own lines under it, more than 4000 characters in all (where a request used to be cut). */
const TEN = [
  "pi-atrium 團隊（Elif）想請 atrium 團隊確認引擎寫入介面（S4b）。",
  "",
  "背景：atrium 透過引擎 CLI 呼叫 pi-atrium，協定是 protocol 1。下面每一項都附上推薦，請回覆同意或改成什麼。",
  "",
  ...Array.from({ length: 10 }, (_, i) => [
    `${i + 1}. **第 ${i + 1} 題：${["憑證", "錯誤碼", "answer 的寫法", "decide 的限制", "status 的確認", "引擎模式", "HTTP API", "需求 id", "收下", "同時回答"][i]}**`,
    `   - 推薦：${"這一題的推薦做法寫在這裡，包含理由、會改哪些檔案、以及另一個選項的缺點。".repeat(10)}`,
    `   - 請確認：atrium 能不能接受？QUESTION-${i + 1}-END`,
  ].join("\n")),
  "",
  "請把回覆交給使用者轉回 pi-atrium 團隊。LAST-LINE",
].join("\n");

function repo(path: string): void {
  mkdirSync(path, { recursive: true });
  git(path, ["init", "-q", "-b", "main"]);
  git(path, ["config", "user.name", "Test"]);
  git(path, ["config", "user.email", "test@example.com"]);
  git(path, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(path, "README.md"), "# Demo\n");
  commitAll(path, "initial");
}

/** atrium and pi-atrium (trusted by default) and yxr-nas (not), each team's lead idle. */
async function office() {
  const dir = tmp("atrium-referral-body-"), root = join(dir, "projects");
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) repo(join(root, p));
  const adapters: Fake[] = [];
  const store = new Store(":memory:");
  const hub = new Hub({
    store, projectsRoot: root, postsRoot: join(dir, "posts"), worktreeRoot: join(dir, "wt"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; },
    gh: () => ({ ok: false, out: "", err: "no GitHub in this test" }),
  });
  hub.updateSettings({ taskTimeoutMin: 0, autoApprove: true, language: "zh-TW" });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Ines" });
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) await hub.giveToTeam(desk.id, p, `look at ${p}`);
  const id = (name: string) => hub.offices.find((o) => o.name === name)!.id;
  const adapter = (e: Employee) => adapters.find((a) => a.started?.office.agentId === e.id)!;
  const lead = (name: string) => hub.managerOf(id(name))!;
  await tick();
  for (const p of ["atrium", "pi-atrium", "yxr-nas"]) { hub.answerUser(lead(p).id, "looked"); adapter(lead(p)).finish(); }
  await tick();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(dir, "login.json")), uploads: new Uploads({ dir: join(dir, "uploads"), store }), hosts: new Set(["127.0.0.1:4801"]), hubUrl: "http://127.0.0.1:4801", port: 4801, mcpPath: join(dir, "mcp.json") });
  return { hub, lead, adapter, server };
}

/** One request to the hub's HTTP API, as the page makes it. */
function get(server: ReturnType<typeof createHubHttpServer>, path: string): Promise<any> {
  return new Promise((done) => {
    const req = Object.assign(Readable.from([]), { method: "GET", url: path, socket: { remoteAddress: "127.0.0.1" }, headers: { host: "127.0.0.1:4801" } });
    const res = {
      statusCode: 200, headers: {} as Record<string, unknown>, body: "",
      writeHead(code: number, h?: Record<string, unknown>) { this.statusCode = code; Object.assign(this.headers, h ?? {}); return this; },
      setHeader(k: string, v: unknown) { this.headers[k] = v; },
      getHeader(k: string) { return this.headers[k]; },
      end(b?: string) { this.body = b ?? ""; done(JSON.parse(this.body || "null")); },
      write() { return true; },
      on() { return this; },
    };
    server.emit("request", req, res);
  });
}

test("a request that waits for the user to pass it on is on its card whole: ten numbered points, more than 4000 characters, every one of them", async () => {
  const o = await office();
  assert.ok(TEN.length > 4000, `the request is ${TEN.length} characters`);
  // yxr-nas is not among the trusted teams: its request waits for the user.
  assert.match(o.hub.askOffice(o.lead("yxr-nas").id, "atrium", TEN), /^The user is asked whether atrium is to get it/);
  const [card] = needs(o.hub).filter((n) => n.kind === "referral");
  assert.equal(card.body, TEN, "the request, not a word missing");
  assert.match(card.around![0], /yxr-nas 的 \S+ 想把這件事交給 atrium/);
  // The card says what passing it on does, not what to type (the page has the button): test/needs-words.test.ts.
  assert.match(card.around![1], /^同意轉交後，/);
  // What the page reads.
  const api = await get(o.server, "/api/needs");
  const shown = api.needs.find((n: any) => n.id === card.id);
  assert.equal(shown.body, TEN);
  for (let i = 1; i <= 10; i++) assert.ok(shown.body.includes(`QUESTION-${i}-END`), `point ${i}`);
  // Passed on, the other office's lead gets it whole, and the log has it whole.
  const before = o.adapter(o.lead("atrium")).prompts.length;
  await o.hub.resolveReferral(card.id.slice("referral:".length), true);
  await tick();
  const sent = o.adapter(o.lead("atrium")).prompts.slice(before).join("\n");
  assert.ok(sent.includes(TEN), "the other lead reads all of it");
  const log = await get(o.server, "/api/handoffs");
  assert.equal(log.handoffs.find((h: any) => h.fromOffice === "yxr-nas").text, TEN);
});

test("a request between trusted teams goes straight and whole: the hand-offs' log has every word, and the other lead reads every word", async () => {
  const o = await office();
  const elif = o.adapter(o.lead("pi-atrium")), before = elif.prompts.length;
  assert.match(o.hub.askOffice(o.lead("atrium").id, "pi-atrium", TEN), /^Passed on to pi-atrium directly/);
  await tick();
  assert.equal(needs(o.hub).filter((n) => n.kind === "referral").length, 0, "no card: it went straight");
  const log = await get(o.server, "/api/handoffs");
  assert.equal(log.handoffs[0].text, TEN, "the user reads all of it in the hand-offs' log");
  assert.ok(elif.prompts.slice(before).join("\n").includes(TEN));
});

test("a request too long to go whole is refused with why, not cut: nothing is passed on or asked of the user", async () => {
  const o = await office();
  const huge = "1. " + "x".repeat(20_001);
  assert.match(o.hub.askOffice(o.lead("yxr-nas").id, "atrium", huge), /at most 20000 go to another office, and nothing is cut/);
  assert.match(o.hub.askOffice(o.lead("atrium").id, "pi-atrium", huge), /nothing is cut/);
  assert.equal(needs(o.hub).filter((n) => n.kind === "referral").length, 0);
  assert.equal(o.hub.handoffsView().handoffs.length, 0);
});

// ---- the card on the page -------------------------------------------------------------

type Node = { tag: string; attrs: Record<string, any>; kids: any[] };
const all = (n: any, out: Node[] = []): Node[] => {
  if (Array.isArray(n)) n.forEach((x) => all(x, out));
  else if (n && typeof n === "object" && n.kids) { out.push(n); all(n.kids, out); }
  return out;
};

const ref = (body: string) => ({ id: "referral:r1", kind: "referral", title: "轉交給 atrium：…", text: "…", body, around: ["Atrium：pi-atrium 的 Elif 想把這件事交給 atrium：", '核准後，atrium（Yuna）會照這段文字去做。\n回答 "approve" 轉交。'], options: ["approve", "reject"], office: "pi-atrium" });

test("Herdr's Atrium panel shows a request from another office whole, not the card's cut text; past its limit it says where all of it is; it only shows", () => {
  const mod = readFileSync(fileURLToPath(new URL("../herdr-app/mods/atrium/main.js", import.meta.url)), "utf8");
  const cardText = new Function(`${mod.match(/^const BODY_MAX = .*$/m)![0]}\n${mod.match(/^function cardText\([\s\S]*?^}$/m)![0]}\nreturn cardText;`)();
  const need = { ...ref(TEN), text: "Atrium：…\n\n" + TEN.slice(0, 3000) + "\n… (cut)" };
  const shown = cardText(need);
  assert.equal(shown.cut, false);
  assert.ok(shown.text.includes(TEN), "every word of it");
  assert.match(shown.text, /^Atrium：pi-atrium 的 Elif 想把這件事交給 atrium：[\s\S]*回答 "approve" 轉交。$/);
  const long = cardText({ ...need, body: "1. " + "長".repeat(13_000) });
  assert.equal(long.cut, true);
  assert.match(long.text, /cut here: 1003 more characters; the whole request is on the office page, press "open in browser"/);
  // Any other card: its text, as before.
  assert.deepEqual(cardText({ id: "plan:p1", kind: "plan", text: "Approve it?" }), { text: "Approve it?", cut: false });
  assert.match(mod, /button\(`op-\$\{need\.id\}-open`, "open in browser", false, \(_e, cx\) => cx\.open_url\(officePage\(this\.hub, "needs"\)\)\)/);
  assert.doesNotMatch(mod.match(/^function cardText\([\s\S]*?^}$/m)![0], /fetch|post\(|answer\(/, "it only shows");
});
