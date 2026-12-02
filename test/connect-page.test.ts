// Connect page: remote read-only gating, group-office handling, in-card errors, and serialized checkbox updates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const hubFile = (name: string) => readFileSync(fileURLToPath(new URL(`../src/hub/${name}`, import.meta.url)), "utf8");
const I18N = new Function(`${hubFile("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };

function fakeMcp(): string {
  const file = join(tmp("atrium-connect-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-line", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "list_conversations", description: "List chats.", inputSchema: { type: "object", properties: {} } },
    { name: "send_message", description: "Send a chat.", inputSchema: { type: "object", properties: {} } },
  ] } });
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "ok:" + m.params.name }] } });
});
`);
  return file;
}

test("HTTP /api/connections exposes canUpdate, localUrl, group/within metadata and keeps POST from elsewhere than this computer's network 403", async () => {
  const dir = tmp("atrium-connect-http-"), script = fakeMcp();
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const grp = hub.saveOffice({ name: "助理", group: true });
  const mail = hub.saveOffice({ name: "信箱", standing: true, within: grp.id, goal: "盯信箱" });
  const linePost = hub.saveOffice({ name: "LINE", standing: true, within: grp.id, goal: "盯 LINE" });

  const kinds: Kind[] = [{ id: "line", label: "LINE", note: "", fields: [], launch: () => ({ command: process.execPath, args: [script] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 5000 });
  const line = await connections.add({ source: "kind:line", name: "line", offices: [mail.id] });

  const login = new Login(join(dir, "login.json"));
  login.setPassword("secret-pass-123");
  login.setOpen(true);
  const token = login.signIn("secret-pass-123", "10.0.1.9")!;

  let local = true;
  const hosts = new Set<string>();
  let port = 0;
  const makeServer = (p: number) => createHubHttpServer({ hub, login, uploads, hosts, hubUrl: `http://127.0.0.1:${p}`, port: p, connections, isLocal: () => local, interfaces: () => [] });
  let server = makeServer(0);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  await new Promise<void>((r) => server.close(() => r()));
  hosts.add(`127.0.0.1:${port}`);
  server = makeServer(port);
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${port}`;

  try {
    // Remote signed-in session: GET succeeds with local=false, canUpdate=false; POST is refused with 403.
    local = false;
    const rGet = await fetch(`${base}/api/connections`, { headers: { cookie: `atrium_session=${token}` } });
    assert.equal(rGet.status, 200);
    const remoteView = await rGet.json() as any;
    assert.equal(remoteView.local, false);
    assert.equal(remoteView.canUpdate, false);
    assert.equal(remoteView.noUpdate, "proxy");
    assert.equal(remoteView.localUrl, `http://127.0.0.1:${port}/connect`);
    const grpEntry = remoteView.offices.find((o: any) => o.id === grp.id);
    const lineEntry = remoteView.offices.find((o: any) => o.id === linePost.id);
    assert.equal(grpEntry.group, true);
    assert.equal(lineEntry.group, false);
    assert.equal(lineEntry.within, grp.id);

    const rPost = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `atrium_session=${token}` },
      body: JSON.stringify({ id: line.id, offices: [mail.id, linePost.id] }),
    });
    assert.equal(rPost.status, 403);
    assert.deepEqual(await rPost.json(), { error: "only on the computer the office runs on" });
    assert.deepEqual(connections.list[0].offices, [mail.id], "remote 403 does not alter grants");

    // Local session: granting only the group office still refuses the post; granting the post succeeds.
    local = true;
    const onlyGroup = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: line.id, offices: [grp.id] }),
    });
    assert.equal(onlyGroup.status, 200);
    assert.match(await connections.call(linePost.id, "line", "list_conversations", {}), /^Refused/);

    const withPost = await fetch(`${base}/api/connections/update`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: line.id, offices: [linePost.id] }),
    });
    assert.equal(withPost.status, 200);
    const after = await withPost.json() as any;
    assert.equal(after.canUpdate, true);
    assert.deepEqual(after.connections[0].offices, [linePost.id]);
    assert.equal(await connections.call(linePost.id, "line", "list_conversations", {}), "ok:list_conversations");
  } finally {
    connections.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
    store.close();
  }
});

test("connect page i18n and CSS cover disabled styling, in-card reasons, group hints, and mobile touch targets", () => {
  const html = hubFile("connect.html");
  assert.match(html, /label\.pick\.off \{[^}]*cursor: not-allowed/);
  assert.match(html, /\.off input\[type="checkbox"\] \{ pointer-events: none; \}/);
  assert.match(html, /label\.pick \{[^}]*min-height: 36px/);
  assert.match(html, /@media \(max-width: 700px\)[^\n]*label\.pick \{ min-height: 40px/);
  assert.match(html, /\.note \{[^}]*overflow-wrap: anywhere/);

  I18N.lang = "zh-TW";
  const samples = [
    "This address cannot change who may use a connection. On your home network open http://10.0.1.3:4800/connect instead, or do it on the computer the office runs on (mac-mini).",
    "Connecting, disconnecting, testing and signing in to an account are done only on the computer the office runs on (mac-mini).",
    "only on the computer the office runs on",
    "no active office",
    "no effect",
    "助理 is an office of posts and cannot be selected directly. Select each post under it instead.",
    "助理 is an office of posts, so selecting it does not grant access to its posts. Select the individual posts instead (you can uncheck it here).",
    "Saving…",
  ];
  for (const s of samples) {
    const out = I18N.tr(s);
    assert.notEqual(out, s, `missing zh-TW translation for: ${s}`);
    assert.match(out, /[\u4e00-\u9fff]/, `expected Chinese characters for: ${s}`);
  }
  assert.match(I18N.tr(samples[0]), /http:\/\/10\.0\.1\.3:4800\/connect/);
  assert.match(I18N.tr(samples[5]), /「助理」/);
  I18N.lang = "en";
});
