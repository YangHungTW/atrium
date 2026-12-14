// The user's HTML documents: found in the projects, sorted by kind, and shown in a sandbox that
// reaches no session and no file outside its own project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { DocKeys, findDocs, headOf, kindOf, mayBeDoc, ownRoots } from "../src/hub/docs.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { Hub } from "../src/hub/hub.ts";
import { Login } from "../src/hub/login.ts";
import { createHubHttpServer, PAGE_CSP } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { grouped, nameOf } from "../src/hub/ui/docs.js";
import { tmp } from "./repo.ts";

const data2 = (root: string) => join(root, "..", `${root.split("/").pop()}-subs`);
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };

test("docs: a kind by the words of its path or title", () => {
  assert.equal(kindOf("design/wireframes/cart.html"), "wireframe");
  assert.equal(kindOf("docs/completed/x/prototype.html"), "prototype");
  assert.equal(kindOf("docs/workflow.html"), "flow");
  assert.equal(kindOf("a.html", "結帳流程"), "flow");
  assert.equal(kindOf("docs/research-2026.html"), "report");
  assert.equal(kindOf("index.html", "Design system"), "design");
  assert.equal(kindOf("notes.html"), "other");
});

test("docs: an app's own pages are none (built, vendored, served, in its source, hidden)", () => {
  for (const ok of ["docs/flow.html", "prototype.html", "design/wireframes/a.htm"]) assert.ok(mayBeDoc(ok), ok);
  for (const no of ["node_modules/x/a.html", "public/404.html", ".next/server/a.html", "dist/index.html", "src/page.html", ".venv/lib/a.html", "README.md", "assets/logo.png", "docs/README.md", "docs/images/shot.png", "src/docs/a.pdf", "frontend/build/x.html"]) assert.ok(!mayBeDoc(no), no);
});

test("docs: found in a project, whether git keeps it or not, without what git ignores or an app's entry page", () => {
  const root = tmp("atrium-docs-"), shop = join(root, "shop"), blog = join(root, "blog");
  put(join(shop, "docs/checkout-flow.html"), "<!doctype html><title> 結帳 &amp; 流程 </title>");
  put(join(shop, "out/flow.html"), "built");
  put(join(shop, "secret/flow.html"), "ignored");
  put(join(shop, ".gitignore"), "secret/\n");
  put(join(shop, "app/index.html"), "app"); put(join(shop, "app/package.json"), "{}");
  execFileSync("git", ["init", "-q", shop]);
  const sub = join(data2(root), "web"); put(join(sub, "docs/x/prototype.html"), "<title>Sub</title>"); execFileSync("git", ["init", "-q", sub]); execFileSync("git", ["-C", sub, "add", "."]); execFileSync("git", ["-C", sub, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "x"]);
  execFileSync("git", ["-C", shop, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "web"], { stdio: "ignore" });
  put(join(blog, "prototype.html"), "<title>Blog</title>"); put(join(blog, "src/x.html"), "x");
  const docs = findDocs([{ name: "shop", path: shop }, { name: "blog", path: blog }]);
  assert.deepEqual(docs.map((d) => [d.project, d.path, d.kind, d.title]).sort(), [["blog", "prototype.html", "prototype", "Blog"], ["shop", "docs/checkout-flow.html", "flow", "結帳 & 流程"], ["shop", "web/docs/x/prototype.html", "prototype", "Sub"]]);
});

test("docs: a key opens one project's documents and what they load, and nothing else", () => {
  const root = tmp("atrium-dockey-"), shop = join(root, "shop"), other = join(root, "other");
  put(join(shop, "docs/a.html"), "a"); put(join(shop, "docs/s.css"), "s"); put(join(shop, ".env"), "SECRET"); put(join(shop, "docs/.hidden.html"), "h");
  put(join(shop, "server.ts"), "code"); put(join(other, "b.html"), "b");
  symlinkSync(join(other, "b.html"), join(shop, "docs/out.html"));
  const keys = new DocKeys(1000), k = keys.open(shop, 0);
  assert.equal(keys.open(shop, 10), k, "the same while it is fresh");
  assert.ok(keys.file(k, "docs/a.html", 10)?.type.startsWith("text/html"));
  assert.ok(keys.file(k, "docs%2Fs.css", 10)?.type.startsWith("text/css"));
  for (const no of [".env", "docs/.hidden.html", "server.ts", "../other/b.html", "docs/../../other/b.html", "%2e%2e/other/b.html", "docs/out.html", "docs//a.html", "%E0%A4%A"]) assert.equal(keys.file(k, no, 10), undefined, no);
  assert.equal(keys.file("nope-nope-nope-nope-nope", "docs/a.html", 10), undefined);
  assert.equal(keys.file(k, "docs/a.html", 2000), undefined, "a key lasts its while");
});

test("docs: grouped by project (latest first) or by kind (in order), and found by words", () => {
  const d = (project: string, path: string, kind: string, at: number) => ({ project, path, kind, at, title: "" });
  const docs = [d("a", "x.html", "report", 1), d("b", "y.html", "flow", 5), d("a", "z.html", "flow", 3)];
  assert.deepEqual(grouped(docs, "project").map((g: any) => [g.name, g.docs.map((x: any) => x.path)]), [["b", ["y.html"]], ["a", ["z.html", "x.html"]]]);
  assert.deepEqual(grouped(docs, "kind").map((g: any) => g.name), ["流程", "研究報告"]);
  assert.equal(nameOf({ title: "", path: "docs/uat-1/coupon/prototype.html" }), "coupon/prototype.html");
  assert.equal(nameOf({ title: "折扣碼", path: "a/prototype.html" }), "折扣碼");
  assert.deepEqual(grouped(docs, "kind", "研究").map((g: any) => g.docs.map((x: any) => x.path)), [["x.html"]]);
});

test("docs over HTTP: the list needs a session; a document's files need only its key, and come sandboxed", async () => {
  const data = tmp("atrium-docs-http-"), root = join(data, "p");
  put(join(root, "shop/docs/flow.html"), "<title>Flow</title><script>1</script>"); put(join(root, "shop/.env"), "SECRET");
  const store = new Store(join(data, "atrium.sqlite")), uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: root, postsRoot: join(data, "posts"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => { throw new Error("no agents here"); } } as any);
  const login = new Login(join(data, "login.json")), hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "session", hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => true } as any);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  try {
    assert.equal((await fetch(`${base}/api/docs`)).status, 401);
    assert.equal((await fetch(`${base}/api/docs/open?root=shop&path=docs/flow.html`)).status, 401);
    await login.setPassword("test-password-1");
    const signed = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ password: "test-password-1" }) });
    const cookie = String(signed.headers.get("set-cookie")).split(";")[0];
    const list = await (await fetch(`${base}/api/docs`, { headers: { cookie } })).json();
    assert.deepEqual(list.docs.map((d: any) => [d.project, d.path, d.kind]), [["shop", "docs/flow.html", "flow"]]);
    assert.equal((await fetch(`${base}/api/docs/open?root=shop&path=.env`, { headers: { cookie } })).status, 404, "only a document found");
    const { url } = await (await fetch(`${base}/api/docs/open?root=shop&path=docs/flow.html`, { headers: { cookie } })).json();
    const page = await fetch(base + url, { headers: { origin: "null" } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>Flow/);
    const csp = String(page.headers.get("content-security-policy"));
    assert.match(csp, /^sandbox allow-scripts /); assert.ok(!csp.includes("allow-same-origin"), "no origin of the hub's");
    assert.match(csp, /connect-src 'self'/); assert.match(csp, /form-action 'none'/);
    assert.equal(page.headers.get("set-cookie"), null);
    assert.equal((await fetch(base + url.replace("docs/flow.html", ".env"))).status, 404);
    assert.match(PAGE_CSP, /frame-src 'self'/); assert.match(PAGE_CSP, /frame-ancestors 'none'/);
  } finally { server.close(); }
});

test("docs: /app has a tab for them, and a document is drawn in a sandboxed frame", () => {
  const app = readFileSync(new URL("../src/hub/app.html", import.meta.url), "utf8"), ui = readFileSync(new URL("../src/hub/ui/docs.js", import.meta.url), "utf8");
  assert.match(app, /\["docs", "文件"\]/);
  assert.match(app, /f\.kind === "doc" \? DOCS\.viewDoc\(f\)/);
  const sb = /sandbox: "([^"]+)"/.exec(ui)![1];
  assert.ok(sb.includes("allow-scripts") && !sb.includes("allow-same-origin"));
});

test("docs: Markdown, PDFs and pictures too, in a project's folder for documents, or anywhere in the user's own", () => {
  for (const yes of ["docs/plan.md", "design/flow.pdf", "docs/wire/cart.png", "research/x.markdown", "文件/流程.svg"]) assert.ok(mayBeDoc(yes), yes);
  for (const no of ["notes.md", "docs/CHANGELOG.md", "docs/assets/a.png", "logo.png"]) assert.ok(!mayBeDoc(no), no);
  assert.ok(mayBeDoc("anything/notes.md", true) && mayBeDoc("a.png", true), "the user's own folder holds documents only");
  const own = tmp("atrium-own-docs-");
  put(join(own, "shop/cart.md"), "---\ntitle: 購物車流程\ntags: [結帳, 手機]\nkind: flow\n---\n# ignored\n");
  put(join(own, "loose.pdf"), "%PDF"); put(join(own, "shop/sub/x.png"), "png");
  const roots = ownRoots(own);
  assert.deepEqual(roots.map((r) => [r.name, r.loose ?? false]), [["shop", false], ["（未分類）", true]]);
  const docs = findDocs(roots);
  const cart = docs.find((d) => d.path === "cart.md")!;
  assert.deepEqual([cart.root, cart.project, cart.title, cart.kind, cart.type, cart.tags, cart.own], ["~shop", "shop", "購物車流程", "flow", "md", ["結帳", "手機"], true]);
  assert.deepEqual(docs.filter((d) => d.root === "~（未分類）").map((d) => d.path), ["loose.pdf"], "a loose root takes only its loose files");
  assert.ok(docs.some((d) => d.path === "sub/x.png" && d.type === "image"));
});

test("docs: a page says its title, tags and kind in its head", () => {
  assert.deepEqual(headOf('<title>結帳 &amp; 付款</title><meta name="atrium:tags" content="結帳, 手機"><meta name="atrium:kind" content="wireframe">', "html"), { title: "結帳 & 付款", tags: ["結帳", "手機"], kind: "wireframe" });
  assert.deepEqual(headOf('<meta content="a,b" name="keywords"><title>X</title>', "html"), { title: "X", tags: ["a", "b"], kind: undefined });
  assert.deepEqual(headOf("# 標題\n\ntext", "md"), { title: "標題", tags: [], kind: undefined });
});

class Fake implements AgentAdapter {
  platform: Platform; events = emitter<AgentEvent>(); prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(_o: StartOptions) { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {} answer() {} async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

test("docs: an agent shares what it wrote; it waits in 待辦 when asked to be looked at, and what the user says of it goes to that agent", async () => {
  const root = tmp("atrium-share-"), own = join(root, "own"), projects = join(root, "p");
  mkdirSync(join(projects, "shop"), { recursive: true });
  const adapters: Fake[] = [];
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: projects, docsRoot: own, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: (p) => { const a = new Fake(p); adapters.push(a); return a; } });
  const desk = await hub.hire({ platform: "claude", role: "desk", name: "Dana" });
  const t = hub.instruct("draw the checkout flow");
  await new Promise((r) => setTimeout(r, 20));
  put(join(own, "shop/checkout.html"), "<title>結帳流程</title>");
  put(join(root, "elsewhere.md"), "# x");
  assert.match(hub.shareDoc(desk.id, "/etc/hosts"), /Only a page/);
  assert.match(hub.shareDoc(desk.id, join(root, "elsewhere.md")), /in no place the office shows documents from[\s\S]*own\/<project>/);
  assert.match(hub.shareDoc(desk.id, join(own, "shop/checkout.html"), { note: "第一版", review: true }), /Shared checkout\.html; it waits for the user in 待辦/);
  assert.deepEqual(hub.snapshot().tasks.find((x) => x.id === t.id)!.report?.docs, [{ root: "~shop", path: "checkout.html" }]);
  const listed = hub.docs.list().find((d) => d.path === "checkout.html")!;
  assert.equal(listed.share?.byName, "Dana");

  const need = needs(hub).find((n) => n.kind === "doc")!;
  assert.deepEqual([need.title, need.doc], ["Look at: checkout.html", { root: "~shop", path: "checkout.html" }]);
  await answerNeed(hub, need.id, "付款那步要先選發票");
  assert.equal(needs(hub).filter((n) => n.kind === "doc").length, 0, "answered is looked at");
  const about = hub.snapshot().tasks.find((x) => x.title.startsWith("About checkout.html"))!;
  assert.equal(about.assigneeId, desk.id, "to the one who wrote it");
  assert.match(about.body!, /which you shared[\s\S]*付款那步要先選發票[\s\S]*share_doc it again/);
  assert.deepEqual(hub.docs.comments("~shop", "checkout.html").map((c) => [c.text, c.to]), [["付款那步要先選發票", "Dana"]]);
  assert.throws(() => hub.commentDoc("~shop", "nope.html", "x"), /no such document/);
});

test("docs: the office comes with the skill write-doc, never removed or rewritten, only turned off; an older hub's copy of it gives way", () => {
  const store = new Store(":memory:"), own = join(tmp("atrium-skill-"), "docs");
  // What an older hub gave into the store once, and the user's own skill beside it.
  store.set("skills", [{ name: "write-doc", description: "old", body: "old text", by: "Atrium", at: 1 }, { name: "mine", description: "Mine.", body: "x", by: "you", at: 2 }]);
  const make = () => new Hub({ store, docsRoot: own, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", createAdapter: () => { throw new Error("none"); } });
  const hub = make(), k = hub.skills.find((x) => x.name === "write-doc")!;
  assert.equal(k.by, "Atrium");
  assert.equal(k.builtin, true);
  assert.ok(k.body.includes(`${own}/<project>/`) && /viewport/.test(k.body) && /390 px/.test(k.body) && /share_doc/.test(k.body));
  assert.deepEqual((store.get("skills") as any[]).map((x) => x.name), ["mine"], "the old copy is dropped from the store");
  assert.throws(() => hub.removeSkill("write-doc"), /only turned off/);
  hub.setSkillOff("write-doc", true);
  assert.equal(make().skills.find((x) => x.name === "write-doc")?.off, true);
});
