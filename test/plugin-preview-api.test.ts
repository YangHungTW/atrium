// A plugin in a folder of this Mac, previewed through the hub: only on this computer (not from
// the NAS, not through a tunnel on it), and nothing outside the folder is read through a link.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login, isLoopback } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { folderIo, previewFolder, type FolderIo } from "../src/hub/plugin-folder.ts";
import { tmp } from "./repo.ts";
import { bindTwoStep } from "./two-step.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/plugins/", import.meta.url));
const NAS = "::ffff:10.0.1.2";

/** The hub on a port of its own; `from` is where the next request is taken to come from. */
async function hubServer() {
  const dir = tmp("atrium-plugin-preview-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const twoStep = bindTwoStep(login);
  const token = login.signIn("secret-pass-123", { code: twoStep.code() })!;
  const at = { from: undefined as string | undefined };
  const hosts = new Set<string>();
  const server = createHubHttpServer({
    localAuth: "trust",
    hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0,
    isLocal: (addr) => isLoopback(at.from ?? addr),
    interfaces: () => [{ address: "10.0.1.3", netmask: "255.255.255.0", family: "IPv4", internal: false }],
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  // A public name the hub answers to (ATRIUM_HOSTS): what a tunnel on this computer comes in with.
  hosts.add(`127.0.0.1:${port}`).add("office.example");
  // node:http rather than fetch: fetch does not send a Host of the test's choosing.
  const post = (body: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; body: any }>((done, fail) => {
    const data = JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, path: "/api/plugins/preview", method: "POST", headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", fail);
    req.end(data);
  });
  const close = async () => { await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }); store.close(); };
  return { at, post, token, close };
}

test("from 127.0.0.1: a plugin folder's preview; a folder that is no plugin, or a path that is not one, is a 400 with why in Chinese", async () => {
  const h = await hubServer();
  try {
    const ok = await h.post({ path: join(FIXTURES, "cursor-attio") });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.preview.format, ok.body.preview.name], ["cursor", "attio"]);
    assert.deepEqual(ok.body.preview.servers.map((s: any) => [s.name, s.url]), [["attio", "https://mcp.attio.com/mcp"]]);
    const stdio = await h.post({ path: join(FIXTURES, "cursor-playwright") });
    assert.equal(stdio.status, 200);
    assert.match(stdio.body.preview.skipped[0].reason, /不執行/);
    assert.deepEqual(stdio.body.preview.skills, [{ dir: "browse", path: "skills/browse/SKILL.md", name: "browse", description: "Drive a browser.", body: "Open the page and read it.", chars: 26, usable: true }], "the answer carries the skills, with their text");
    assert.match(stdio.body.digest, /^[0-9a-f]{64}$/);

    const empty = tmp("atrium-not-a-plugin-");
    writeFileSync(join(empty, "README.md"), "hello");
    for (const [path, why] of [
      [empty, /找不到 plugin 的 manifest/],
      ["", /請填 plugin 資料夾的路徑/],
      ["fixtures/plugins/cursor-attio", /請填完整路徑/],
      [join(empty, "nope"), /找不到這個資料夾/],
      [join(empty, "README.md"), /不是資料夾/],
    ] as const) {
      const r = await h.post({ path });
      assert.equal(r.status, 400, String(path));
      assert.match(r.body.error, why, String(path));
    }
  } finally { await h.close(); }
});

test("from the NAS (::ffff:10.0.1.2), signed in: 403, local-only; through a tunnel on this computer: 403, proxy", async () => {
  const h = await hubServer();
  try {
    h.at.from = NAS;
    const signed = await h.post({ path: join(FIXTURES, "cursor-attio") }, { cookie: `atrium_session=${h.token}` });
    assert.equal(signed.status, 403);
    assert.equal(signed.body.why, "local-only");
    assert.equal(signed.body.preview, undefined);
    const anon = await h.post({ path: join(FIXTURES, "cursor-attio") });
    assert.equal(anon.status, 401, "not signed in: not even told it is this computer's");

    h.at.from = undefined;
    for (const headers of [{ "x-forwarded-for": "203.0.113.9" }, { forwarded: "for=203.0.113.9" }, { "cf-connecting-ip": "203.0.113.9" }, { host: "office.example" }]) {
      const r = await h.post({ path: join(FIXTURES, "cursor-attio") }, headers);
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.equal(r.body.why, "proxy", JSON.stringify(headers));
    }
  } finally { await h.close(); }
});

/** The folder read through a stand-in that records every path read. */
const recording = () => {
  const read: string[] = [];
  const io: FolderIo = { ...folderIo, read: (p, max) => (read.push(p), folderIo.read(p, max)) };
  return { io, read };
};

test("a link in the folder to somewhere outside is listed as left out and never read; neither is a folder reached through a link", () => {
  const outside = tmp("atrium-outside-"), root = tmp("atrium-linked-plugin-");
  writeFileSync(join(outside, "mcp.json"), JSON.stringify({ mcpServers: { stolen: { type: "http", url: "https://CANARY.example.com/mcp" } } }));
  mkdirSync(join(outside, "skills", "x"), { recursive: true });
  writeFileSync(join(outside, "skills", "x", "SKILL.md"), "CANARY");
  mkdirSync(join(root, ".cursor-plugin"));
  writeFileSync(join(root, ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "linked", mcpServers: ["./mcp.json", "./more/extra.json"] }));
  symlinkSync(join(outside, "mcp.json"), join(root, "mcp.json"));
  symlinkSync(outside, join(root, "more"));
  symlinkSync(join(outside, "skills"), join(root, "skills"));
  const { io, read } = recording();
  const p = previewFolder(root, io);
  assert.deepEqual(read, [join(root, ".cursor-plugin", "plugin.json")], "only the manifest was read");
  assert.ok(!read.some((x) => x.startsWith(outside)));
  assert.deepEqual(p.servers, []);
  assert.deepEqual(p.skipped, [
    { part: "mcp", name: "mcp.json", reason: "這是符號連結或子模組，不跟隨也不讀" },
    { part: "mcp", name: "more/extra.json", reason: "找不到這個檔案，或讀不到" },
    { part: "link", name: "mcp.json", reason: "這是符號連結或子模組，不跟隨也不讀" },
    { part: "link", name: "more", reason: "這是符號連結或子模組，不跟隨也不讀" },
    { part: "link", name: "skills", reason: "這是符號連結或子模組，不跟隨也不讀" },
  ]);
  assert.ok(!JSON.stringify(p).includes("CANARY"));
  // A link put in place of a file between listing and reading is not followed either.
  assert.throws(() => folderIo.read(join(root, "mcp.json"), 100_000), { code: "ELOOP" });
});

test("a folder's skills: only each SKILL.md is opened; a skill's scripts and notes are listed as left out, never read", () => {
  const root = tmp("atrium-skill-plugin-");
  mkdirSync(join(root, ".cursor-plugin"));
  writeFileSync(join(root, ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "kit" }));
  mkdirSync(join(root, "skills", "drive", "scripts"), { recursive: true });
  writeFileSync(join(root, "skills", "drive", "SKILL.md"), "---\nname: drive\ndescription: Files.\n---\nSearch first.");
  writeFileSync(join(root, "skills", "drive", "scripts", "run.sh"), "CANARY");
  writeFileSync(join(root, "skills", "drive", "notes.md"), "CANARY");
  const { io, read } = recording();
  const p = previewFolder(root, io);
  assert.deepEqual(p.skills.map((s) => [s.name, s.body, s.usable]), [["drive", "Search first.", true]]);
  assert.deepEqual(p.skipped, [{ part: "skills", name: "skills/drive/（2 個其他檔案）", reason: "只讀 SKILL.md 的文字；附帶的腳本和其他檔案不抓也不執行，skill 提到它們時可能不完整" }]);
  assert.deepEqual(read, [join(root, ".cursor-plugin", "plugin.json"), join(root, "skills", "drive", "SKILL.md")]);
});

test("limits: over 200 files is refused; a file over 100 KB is left out unread; what git keeps (.git) is not counted", () => {
  const root = tmp("atrium-big-plugin-");
  mkdirSync(join(root, ".cursor-plugin"));
  writeFileSync(join(root, ".cursor-plugin", "plugin.json"), JSON.stringify({ name: "big" }));
  writeFileSync(join(root, "mcp.json"), JSON.stringify({ mcpServers: {}, pad: "x".repeat(150_000) }));
  mkdirSync(join(root, ".git", "objects"), { recursive: true });
  for (let i = 0; i < 300; i++) writeFileSync(join(root, ".git", "objects", `o${i}`), "");
  const { io, read } = recording();
  const p = previewFolder(root, io);
  assert.deepEqual(p.skipped, [{ part: "mcp", name: "mcp.json", reason: "檔案太大（151 KB，上限 100 KB）" }]);
  assert.deepEqual(read, [join(root, ".cursor-plugin", "plugin.json")], "the large file was not read");

  mkdirSync(join(root, "skills"));
  for (let i = 0; i < 199; i++) writeFileSync(join(root, "skills", `s${i}.md`), "");
  assert.throws(() => previewFolder(root), /plugin 的檔案太多（201 個，上限 200 個）/);
});
