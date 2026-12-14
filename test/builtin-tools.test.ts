// The browser tools the office comes with: Playwright MCP (a connection) and Webwright (a skill).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLAYWRIGHT_CLOSED, ensureWebwright, playwrightKind, webwrightPython, webwrightReady, webwrightRuns, webwrightSkill } from "../src/hub/builtin-tools.ts";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

test("Playwright: the user's Chrome without a window and with a profile in memory, from the pinned connector; none without Chrome", () => {
  const data = tmp("atrium-data-"), chrome = join(tmp("atrium-chrome-"), "Chrome");
  writeFileSync(chrome, "");
  const k = playwrightKind(data, chrome), l = k.launch({});
  assert.match(l.args![0], /tools\/playwright\/node_modules\/@playwright\/mcp\/cli\.js$/);
  assert.deepEqual(l.args!.slice(1, 6), ["--browser", "chrome", "--headless", "--isolated", "--output-dir"]);
  assert.ok(existsSync(l.args![6]), "its snapshots go to a folder of the hub's");
  assert.equal(k.blocked?.(), undefined);
  const none = playwrightKind(data, join(data, "no-chrome"));
  assert.match(none.blocked?.()?.why ?? "", /Google Chrome/);
  assert.equal(none.available?.(), false);
  assert.deepEqual(PLAYWRIGHT_CLOSED, ["browser_run_code_unsafe", "browser_file_upload"]);
  const pkg = JSON.parse(readFileSync(new URL("../connectors/playwright/package.json", import.meta.url), "utf8"));
  assert.match(pkg.dependencies["@playwright/mcp"], /^\d+\.\d+\.\d+$/, "an exact version");
});

test("Webwright's Python: a virtual environment of the hub's own, every package by its hash, then Firefox; installed once per lockfile", async () => {
  const data = tmp("atrium-data-"), from = tmp("atrium-ww-"), ran: string[][] = [];
  writeFileSync(join(from, "requirements.txt"), "playwright==1.66.0 --hash=sha256:aa\n");
  const exec = async (file: string, args: string[]) => {
    ran.push([file, ...args]);
    if (args[0] === "venv") { mkdirSync(join(args.at(-1)!, "bin"), { recursive: true }); writeFileSync(join(args.at(-1)!, "bin", "python"), ""); }
  };
  assert.equal(webwrightReady(data, from), false);
  await ensureWebwright(data, { exec, from, uv: "/x/uv" });
  const py = webwrightPython(data);
  assert.deepEqual(ran.map((r) => r.slice(0, 3)), [["/x/uv", "venv", "--quiet"], ["/x/uv", "pip", "install"], [py, "-m", "playwright"]]);
  assert.ok(ran[0].includes("only-system"), "this Mac's own Python, never one uv downloads");
  assert.ok(ran[1].includes("--require-hashes"));
  assert.deepEqual(ran[2], [py, "-m", "playwright", "install", "firefox"]);
  assert.equal(webwrightReady(data, from), true);
  await ensureWebwright(data, { exec, from, uv: "/x/uv" });
  assert.equal(ran.length, 3, "the same lockfile: nothing again");
  writeFileSync(join(from, "requirements.txt"), "playwright==1.67.0 --hash=sha256:bb\n");
  assert.equal(webwrightReady(data, from), false);
  await ensureWebwright(data, { exec, from, uv: null });
  assert.deepEqual(ran.slice(3).map((r) => r.slice(0, 3)), [["python3", "-m", "venv"], [py, "-m", "pip"], [py, "-m", "playwright"]], "without uv: python3's venv");
});

test("Webwright's skill: Atrium's note first (its Python, a workspace outside every repository), then Microsoft's text and references", () => {
  const data = tmp("atrium-data-");
  const k = webwrightSkill(data, { ready: true });
  assert.equal(k.name, "webwright");
  assert.equal(k.builtin, true);
  assert.ok(k.body.indexOf(webwrightPython(data)) < k.body.indexOf("# CUAWright browser skill"));
  assert.match(k.body, new RegExp(`${webwrightRuns(data)}/<your name>-`));
  assert.match(k.body, /never inside a project or your worktree/);
  assert.match(k.body, /## reference\/playwright_patterns\.md[\s\S]*async_playwright/);
  assert.doesNotMatch(k.body, /^---\nname:/, "its frontmatter is not part of the text");
  assert.doesNotMatch(k.body, /Not ready yet|Not usable now/);
  assert.match(webwrightSkill(data, { ready: false }).body, /Not ready yet[\s\S]*Do not install it yourself/);
  assert.match(webwrightSkill(data, { ready: false, error: "no python3" }).body, /Not usable now.*no python3/);
});

test("a connection the office comes with: made once, open to every office with all but the closed tools, turned off but never removed", async () => {
  const kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const script = join(tmp("atrium-mcp-"), "server.mjs");
  writeFileSync(script, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "b", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: ["browser_navigate", "browser_click", "browser_run_code_unsafe"].map((name) => ({ name, inputSchema: { type: "object" } })) } });
});`);
  const kinds: Kind[] = [{ id: "browser", label: "Browser", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const c = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  try {
    const made = await c.ensureBuiltin("kind:browser", ["browser_run_code_unsafe"]);
    assert.equal(made?.builtin, true);
    assert.equal(made?.everyone, true);
    assert.deepEqual(made?.tools, ["browser_navigate", "browser_click"]);
    assert.throws(() => c.disconnect(made!.id), /comes with the office: turn it off instead/);
    assert.throws(() => c.remove(made!.id), /comes with the office: it is not removed, only turned off/);
    c.update(made!.id, { enabled: false });
    const again = await new Connections({ store, file: () => ({}), kinds, callMs: 5000 }).ensureBuiltin("kind:browser");
    assert.equal(again?.id, made!.id, "never made twice");
    assert.equal(again?.enabled, false, "the user turned it off: it stays off");
    assert.equal(await new Connections({ store: { get: () => undefined, set() {} }, file: () => ({}), kinds: [{ ...kinds[0], blocked: () => ({ why: "no", fix: "" }) }] }).ensureBuiltin("kind:browser"), undefined, "nothing made where it cannot run");
  } finally {
    c.close();
  }
});
