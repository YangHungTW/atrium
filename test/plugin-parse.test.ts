// Plugins in Cursor's and Claude Code's format, read offline: what would be connected, what is
// left out and why, and that reading one starts nothing, looks nothing up and expands nothing.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import dns from "node:dns";
import { readdirSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePlugin, PluginRefused, staticUrlProblem, clean, type PluginFiles } from "../src/hub/plugin.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/plugins/", import.meta.url));

/** A fixture folder as a plugin's files: every file under it, by its path from the folder. */
function fixture(name: string, links: string[] = []): PluginFiles {
  const dir = join(FIXTURES, name);
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1)).sort();
  return { paths, read: (p) => readFileSync(join(dir, p), "utf8"), links };
}

/** Files given in the test itself. */
const files = (all: Record<string, string>, extra: string[] = []): PluginFiles => ({ paths: [...Object.keys(all), ...extra], read: (p) => all[p] });

const NO_LOCAL = "Atrium 一律不執行 plugin 帶來的本機程式";
const LOCAL_FIX = "如果這個服務有遠端（https）版本，改用遠端版本";
const PUBLIC_FIX = "改用公開的 https 網址";
const PATH_FIX = "把檔案放在 plugin 資料夾裡，用 ./ 開頭的相對路徑";
const ONLY_MCP = (what: string) => `這一版只接 plugin 的遠端 MCP；${what} 不安裝，也不會加進同事的說明`;
const plain = (name: string, url: string) => ({ name, transport: "http", url, headers: {}, variables: [] });

// Every way the hub could run a program, reach the network or look up a name: counted, and none may be used.
const doubles = [
  ...["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"].map((m) => [cp, m] as const),
  ...["lookup", "resolve", "resolve4", "resolve6", "resolveAny"].map((m) => [dns, m] as const),
  ...["lookup", "resolve", "resolve4", "resolve6"].map((m) => [dns.promises, m] as const),
  [globalThis, "fetch"] as const,
].map(([obj, m]) => ({ name: m, fn: mock.method(obj as any, m, () => { throw new Error(`${m} was called`); }) }));
syncBuiltinESMExports();

test("Cursor: a remote server is connected as it is written; Cursor's own fields are said to be ignored", () => {
  const p = parsePlugin(fixture("cursor-attio"));
  assert.deepEqual([p.format, p.name, p.displayName, p.version, p.homepage], ["cursor", "attio", "Attio", "1.0.0", "https://docs.attio.com/mcp/overview"]);
  assert.deepEqual(p.servers, [plain("attio", "https://mcp.attio.com/mcp")]);
  assert.deepEqual(p.skipped, []);
  assert.deepEqual(p.ignoredFields, ["mcpServers.attio.placement", "minClientVersions"]);
  assert.deepEqual(p.permissions, [{ server: "attio", host: "mcp.attio.com", headers: [], fill: [], signIn: "none", scopes: [] }]);
});

test("Cursor: a server that is a program on this computer (playwright through npx) is left out, never run", () => {
  const p = parsePlugin(fixture("cursor-playwright"));
  assert.deepEqual(p.servers, []);
  assert.ok(!p.servers.some((s) => s.name === "playwright"));
  assert.deepEqual(p.skipped, [
    { part: "mcp", name: "playwright", reason: `這是要在本機執行的程式（npx）；${NO_LOCAL}`, fix: LOCAL_FIX },
    { part: "skills", name: "skills/", reason: ONLY_MCP("skill") },
  ]);
  assert.match(p.skipped[0].reason, /不執行/);
  assert.deepEqual(p.permissions, []);
});

test("Cursor: ${VAR}, ${VAR:-d} and ${env:VAR} become what the user fills in; ${env:HOME} is never this computer's home", () => {
  const p = parsePlugin(fixture("cursor-hunter"));
  assert.deepEqual(p.servers, [{
    name: "hunter", transport: "http", url: "https://mcp.hunter.io/${REGION}/mcp",
    headers: { "X-API-Key": "${HUNTER_API_KEY}", "X-Home": "${HOME}" },
    variables: [
      { name: "REGION", label: "Region", secret: false, default: "v1" },
      { name: "HUNTER_API_KEY", label: "Hunter API key", description: "From hunter.io, API settings.", secret: true },
      { name: "HOME", secret: false },
    ],
  }]);
  assert.deepEqual(p.skipped, []);
  assert.equal(p.permissions[0].signIn, "key");
  const all = JSON.stringify(p);
  assert.ok(!all.includes(homedir()) && !all.includes(String(process.env.HOME)), "the hub's own HOME is not put in");
  assert.equal(p.servers[0].headers["X-Home"], "${HOME}");
});

test("Cursor: auth becomes OAuth with its scopes, without the client id; a server through Cursor's own proxy is left out", () => {
  const p = parsePlugin(fixture("cursor-x"));
  assert.deepEqual(p.servers, [{ ...plain("x", "https://api.x.com/mcp"), oauth: { scopes: ["tweet.read", "users.read", "offline.access"] } }]);
  assert.deepEqual(p.skipped, [{ part: "mcp", name: "x-proxy", reason: "這個服務走 Cursor 自家的轉接，只在 Cursor 裡能用", fix: "改用服務商自己的 MCP 網址" }]);
  assert.ok(!JSON.stringify(p).includes("NGdZYmo4"), "the client id registered to Cursor is not kept");
  assert.ok(!p.servers.some((s) => s.variables.some((v) => /CLIENT_(ID|SECRET)/.test(v.name))));
  assert.deepEqual(p.permissions, [{ server: "x", host: "api.x.com", headers: [], fill: [], signIn: "oauth", scopes: ["tweet.read", "users.read", "offline.access"] }]);
});

test("Claude Code: .mcp.json with a local program, http, sse and ws; hooks, commands and agents are listed as left out", () => {
  const p = parsePlugin(fixture("claude-dotmcp"));
  assert.equal(p.format, "claude");
  assert.deepEqual(p.servers, [
    {
      name: "docs", transport: "http", url: "https://mcp.docs.example.com/mcp", headers: { Authorization: "Bearer ${user_config.api_token}" },
      variables: [{ name: "user_config.api_token", label: "Docs API token", description: "Settings, API.", secret: true }],
    },
    { ...plain("events", "https://events.docs.example.com/sse"), transport: "sse" },
  ]);
  assert.deepEqual(p.skipped, [
    { part: "mcp", name: "indexer", reason: `這是要在本機執行的程式（node）；${NO_LOCAL}`, fix: LOCAL_FIX },
    { part: "mcp", name: "live", reason: "不支援的傳輸方式「ws」", fix: "請服務改提供 http 或 sse 的網址" },
    { part: "hooks", name: "hooks/", reason: `hooks 會在本機執行 plugin 的程式；${NO_LOCAL}` },
    { part: "agents", name: "agents/", reason: ONLY_MCP("agent") },
    { part: "commands", name: "commands/", reason: ONLY_MCP("command") },
  ]);
});

test("Claude Code: mcpServers in the manifest as a list of files and maps; paths out of the plugin, bundles and headersHelper are left out", () => {
  const p = parsePlugin(fixture("claude-inline"));
  assert.equal(p.displayName, "Tickets OFFICIAL evil", "colours, bells and right-to-left marks are taken out");
  assert.equal(p.description, "Issue tracker. Line two.");
  assert.deepEqual(p.servers, [
    plain("search", "https://search.tickets.example.com/mcp"),
    { ...plain("tracker", "https://mcp.tickets.example.com/mcp"), oauth: { scopes: ["issues:read", "issues:write"] } },
  ]);
  assert.deepEqual(p.skipped, [
    { part: "mcp", name: "signed", reason: `headersHelper 要在本機執行指令產生標頭；${NO_LOCAL}` },
    { part: "mcp", name: "../outside.json", reason: "路徑不能含 ..（不能跑到 plugin 資料夾外面）", fix: PATH_FIX },
    { part: "mcp", name: "/etc/mcp.json", reason: "不能用絕對路徑", fix: PATH_FIX },
    { part: "mcp", name: "./server.mcpb", reason: `MCP bundle 是要在本機執行的程式；${NO_LOCAL}` },
  ]);
  assert.deepEqual(p.ignoredFields, ["mcpServers.tracker.timeout", "engines"]);
});

test("only a public https address: http, private and loopback addresses, local names, accounts and keys in the url are left out", () => {
  const p = parsePlugin(fixture("private-url"));
  assert.equal(p.format, "agent-plugins");
  assert.deepEqual(p.servers, [
    plain("public", "https://mcp.example.com/mcp"),
    { ...plain("host-later", "https://${COMPANY_HOST}/mcp"), variables: [{ name: "COMPANY_HOST", secret: false }] },
  ]);
  const off = (name: string, reason: string) => ({ part: "mcp", name, reason, fix: PUBLIC_FIX });
  assert.deepEqual(p.skipped, [
    off("plain-http", "只接受 https:// 開頭的網址"),
    off("ten", "10.0.0.1 是本機或內網位址"),
    off("loopback-decimal", "127.0.0.1 是本機或內網位址"),
    off("localhost", "「localhost」不是公開的網域名稱"),
    off("v6-loopback", "::1 是本機或內網位址"),
    off("v6-mapped", "::ffff:c0a8:105 是本機或內網位址"),
    off("dot-local", "「printer.local」是本機或內網的名稱"),
    off("userinfo", "網址裡不能帶帳號密碼"),
    off("key-in-query", "網址的查詢參數「api_key」看起來是金鑰；金鑰不能寫在網址裡"),
  ]);
});

test("a plugin of rules and hooks only: nothing connected, each part left out with why; a link is never read", () => {
  const read: string[] = [], f = fixture("editor-only", ["skills/shared"]);
  const p = parsePlugin({ ...f, read: (x) => (read.push(x), f.read(x)) });
  assert.deepEqual(p.servers, []);
  assert.deepEqual(p.skipped, [
    { part: "rules", name: "rules/", reason: "Cursor 的規則只在 Cursor 編輯器裡作用，Atrium 不會套用" },
    { part: "hooks", name: "hooks/", reason: `hooks 會在本機執行 plugin 的程式；${NO_LOCAL}` },
    { part: "scripts", name: "scripts/", reason: `這是 plugin 附的程式檔；${NO_LOCAL}` },
    { part: "link", name: "skills/shared", reason: "這是符號連結或子模組，不跟隨也不讀" },
  ]);
  assert.deepEqual(read, [".cursor-plugin/plugin.json"], "only the manifest is read: not the rules, the hooks or the scripts");
});

test("limits: a file over 100 KB, over 200 paths, JSON deeper than 32, .. or an absolute path are refused, with why in Chinese", () => {
  const manifest = JSON.stringify({ name: "big", mcpServers: "./mcp.json" });
  const big = parsePlugin(files({ ".cursor-plugin/plugin.json": manifest, "mcp.json": JSON.stringify({ mcpServers: {}, pad: "x".repeat(100_001) }) }));
  assert.deepEqual(big.skipped, [{ part: "mcp", name: "mcp.json", reason: "檔案太大（101 KB，上限 100 KB）" }]);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": JSON.stringify({ name: "big", pad: "x".repeat(100_001) }) })), (e: Error) => e instanceof PluginRefused && /上限 100 KB/.test(e.message));

  const many = Array.from({ length: 200 }, (_, i) => `skills/s${i}/SKILL.md`);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": manifest }, many)), /plugin 的檔案太多（201 個，上限 200 個）/);
  assert.doesNotThrow(() => parsePlugin(files({ ".cursor-plugin/plugin.json": manifest }, many.slice(1))));

  const nest = (n: number) => "[".repeat(n) + "]".repeat(n);
  const deep = parsePlugin(files({ ".cursor-plugin/plugin.json": manifest, "mcp.json": `{"mcpServers":{"a":{"type":"http","url":"https://a.example.com","x":${nest(31)}}}}` }));
  assert.deepEqual(deep.skipped, [{ part: "mcp", name: "mcp.json", reason: "JSON 巢狀太深（上限 32 層）" }]);
  const ok = parsePlugin(files({ ".cursor-plugin/plugin.json": manifest, "mcp.json": `{"mcpServers":{"a":{"type":"http","url":"https://a.example.com","x":${nest(29)}}}}` }));
  assert.deepEqual(ok.servers.map((s) => s.name), ["a"], "32 deep is still read");
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": `{"name":"deep","x":${nest(40)}}` })), /JSON 巢狀太深（上限 32 層）/);

  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": manifest }, ["../secrets.json"])), /路徑「\.\.\/secrets\.json」路徑不能含 \.\./);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": manifest }, ["/etc/passwd"])), /路徑「\/etc\/passwd」不能用絕對路徑/);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": manifest }, ["C:\\Windows\\x"])), /不能用絕對路徑/);
  const refs = parsePlugin(files({ ".cursor-plugin/plugin.json": JSON.stringify({ name: "refs", mcpServers: ["../up.json", "/abs.json", "./nested/../../up.json", "./missing.json"] }) }));
  assert.deepEqual(refs.skipped.map((s) => [s.name, s.reason]), [
    ["../up.json", "路徑不能含 ..（不能跑到 plugin 資料夾外面）"],
    ["/abs.json", "不能用絕對路徑"],
    ["./nested/../../up.json", "路徑不能含 ..（不能跑到 plugin 資料夾外面）"],
    ["missing.json", "找不到這個檔案，或讀不到"],
  ]);
});

test("a plugin that cannot be read at all says why: no manifest, no name, a name that is not one", () => {
  assert.throws(() => parsePlugin(files({ "README.md": "hi" })), /找不到 plugin 的 manifest/);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": "{ nope" })), /不是正確的 JSON/);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": "{}" })), /沒有 name/);
  assert.throws(() => parsePlugin(files({ ".cursor-plugin/plugin.json": JSON.stringify({ name: "Not A Name" }) })), /只能用小寫英文/);
  // Cursor's manifest comes first when a plugin has both.
  const both = parsePlugin(files({ ".claude-plugin/plugin.json": JSON.stringify({ name: "from-claude" }), ".cursor-plugin/plugin.json": JSON.stringify({ name: "from-cursor" }) }));
  assert.deepEqual([both.format, both.name], ["cursor", "from-cursor"]);
});

test("staticUrlProblem: public https only, by what the address says", () => {
  for (const ok of ["https://mcp.example.com/mcp", "https://mcp.example.com:8443/x?q=1", "https://8.8.8.8/mcp", "https://[2606:4700::1111]/mcp"]) assert.equal(staticUrlProblem(ok), undefined, ok);
  for (const bad of [
    "http://mcp.example.com", "ftp://x.example.com", "not a url", "https://172.20.1.1/", "https://192.168.0.1", "https://169.254.169.254/latest",
    "https://100.64.0.1", "https://0.0.0.0", "https://0x7f.1/", "https://[fe80::1]/", "https://[fd00::1]/", "https://[::]/", "https://[64:ff9b::a00:1]/",
    "https://[2002:c0a8:101::1]/", "https://intranet/", "https://box.internal/", "https://router.lan/", "https://x.home.arpa/", "https://localhost./",
    "https://a.localhost/", "https://u@mcp.example.com/", "https://mcp.example.com/?token=1", "https://mcp.example.com/?sig=1",
  ]) assert.ok(staticUrlProblem(bad), bad);
});

test("clean: control characters, terminal colours and right-to-left marks are taken out of names and lines", () => {
  assert.equal(clean("a\u001b[1;31mb\u001b[0m\u202ec\u2066d\u0000e\nf"), "abcd e f");
  assert.equal(clean("\u001b]8;;https://evil.example\u0007link\u001b]8;;\u0007"), "link");
  assert.equal(clean(42), "");
});

test("reading the plugins ran nothing, reached nothing and looked up nothing", () => {
  for (const d of doubles) assert.equal(d.fn.mock.callCount(), 0, `${d.name} was called`);
});
