// Each office's flow engine, shown in its settings: "Flow engine: Built-in". pi-atrium is there
// but not open, with why and what is to come beside it, on a phone too; the hub takes only the
// built-in engine until pi-atrium has finished its engine mode.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const file = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const page = file("office.html");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
const WHY = "Not open yet: it opens once pi-atrium has finished its engine mode. Until then this office runs on the built-in engine.";

function hubOn() {
  const data = tmp("atrium-engine-"), root = tmp("atrium-projects-");
  for (const p of ["shop", "blog"]) mkdirSync(join(root, p), { recursive: true });
  const store = new Store(join(data, "atrium.sqlite"));
  const hub = new Hub({ store, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null" });
  return { hub, store, data };
}

test("the hub takes only the built-in engine, and keeps it as no setting", () => {
  const { hub, store } = hubOn();
  const tools = hub.saveOffice({ name: "Tools", projects: ["shop"], engine: "builtin" });
  assert.equal(tools.engine, undefined, "built-in is what no setting means");
  for (const bad of ["pi-atrium", "PI-ATRIUM", "builtin ", "custom", "../x"]) {
    assert.throws(() => hub.saveOffice({ id: tools.id, engine: bad }), /is not available: an office runs on the built-in engine until pi-atrium has finished its engine mode/, bad);
    assert.throws(() => hub.saveOffice({ name: "New " + bad, engine: bad }), /is not available/, bad);
  }
  assert.deepEqual(hub.offices.map((o) => o.name), ["Main", "Tools"], "a refused office is not made");
  assert.equal(hub.offices.find((o) => o.id === tools.id)?.engine, undefined, "a refused change leaves the office as it was");
  // No engine named (or emptied): the built-in one, the office otherwise changed as asked.
  assert.equal(hub.saveOffice({ id: tools.id, engine: null, maxConcurrent: 3 }).maxConcurrent, 3);
  assert.equal(hub.saveOffice({ id: "main", engine: "" }).engine, undefined);
  assert.equal(hub.saveOffice({ id: "main", engine: "builtin" }).engine, undefined);
  store.close();
});

test("POST /api/offices refuses another engine with the reason, and takes the built-in one", async () => {
  const { hub, store, data } = hubOn();
  const uploads = new Uploads({ dir: join(data, "uploads"), store });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ localAuth: "trust", hub, login: new Login(join(data, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", isLocal: () => true });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  hosts.add(base.slice(7));
  const post = (body: object) => fetch(`${base}/api/offices`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const no = await post({ id: "main", engine: "pi-atrium" });
    assert.equal(no.status, 400);
    assert.match((await no.json() as any).error, /"pi-atrium" is not available/);
    const yes = await post({ id: "main", engine: "builtin" });
    assert.equal(yes.status, 200);
    assert.equal((await yes.json() as any).offices.find((o: any) => o.id === "main").engine, undefined);
  } finally {
    await new Promise<void>((r) => { server.close(() => { store.close(); r(); }); server.closeAllConnections(); });
  }
});

test("the office's settings show the engine: built-in in use, pi-atrium not open with why beside it, on a phone too", () => {
  const row = page.match(/^function engineRow\(o\) \{[\s\S]*?^\}$/m)?.[0] ?? assert.fail("engineRow is in office.html");
  assert.match(row, /h\("span", \{ class: "muted" \}, "Flow engine"\)/);
  assert.match(row, /"aria-pressed": String\(builtin\)[^\n]*engine: "builtin"[^\n]*"Built-in"\)/);
  assert.match(row, /h\("button", \{ class: "small", disabled: true, "aria-disabled": "true", "aria-describedby": "engine-why-" \+ o\.id \}, "pi-atrium"\)/);
  assert.ok(row.includes(`h("span", { class: "muted why", id: "engine-why-" + o.id }, "${WHY}")`), "the reason and what is to come, as text beside it, not a tooltip");
  // In every office with projects (the main one too); a post or an office of duties runs no plans.
  assert.match(page, /o\.standing \|\| o\.group \? null : engineRow\(o\),\n {4}main \|\| o\.standing \|\| o\.group \? null : h\("div", \{ class: "row small", style: "margin-top:6px" \}, h\("span", \{ class: "grow muted" \}, "Its workers at once/);
  // The row wraps: the reason takes the next line on a narrow screen rather than being cut.
  assert.match(page, /\.engine \.why \{ flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; \}/);
  assert.doesNotMatch(page, /\.engine[^{]*\{[^}]*display: none/);
});

test("the engine's words are in both languages", () => {
  I18N.lang = "zh-TW";
  assert.equal(I18N.tr("Flow engine"), "流程引擎");
  assert.equal(I18N.tr("Built-in"), "內建");
  assert.equal(I18N.tr(WHY), "還不能選：等 pi-atrium 完成引擎模式後開放。在那之前，這間辦公室用內建引擎。");
  assert.equal(I18N.tr("pi-atrium"), "pi-atrium");
  I18N.lang = "en";
  for (const en of ["Flow engine", "Built-in", WHY]) assert.equal(I18N.tr(en), en);
});
