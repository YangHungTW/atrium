// The user's HTML documents: found in the projects, sorted by kind, and shown in a sandbox that
// reaches no session and no file outside its own project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { DocKeys, findDocs, kindOf, mayBeDoc } from "../src/hub/docs.ts";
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
  for (const no of ["node_modules/x/a.html", "public/404.html", ".next/server/a.html", "dist/index.html", "src/page.html", ".venv/lib/a.html", "docs/a.md", "frontend/build/x.html"]) assert.ok(!mayBeDoc(no), no);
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
    assert.equal((await fetch(`${base}/api/docs/open?project=shop&path=docs/flow.html`)).status, 401);
    await login.setPassword("test-password-1");
    const signed = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ password: "test-password-1" }) });
    const cookie = String(signed.headers.get("set-cookie")).split(";")[0];
    const list = await (await fetch(`${base}/api/docs`, { headers: { cookie } })).json();
    assert.deepEqual(list.docs.map((d: any) => [d.project, d.path, d.kind]), [["shop", "docs/flow.html", "flow"]]);
    assert.equal((await fetch(`${base}/api/docs/open?project=shop&path=.env`, { headers: { cookie } })).status, 404, "only a document found");
    const { url } = await (await fetch(`${base}/api/docs/open?project=shop&path=docs/flow.html`, { headers: { cookie } })).json();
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
