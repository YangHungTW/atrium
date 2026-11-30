// Connections: the user's services, started and kept by the hub, used by agents through the office.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connections, reads, type Kind } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

/** A small MCP server: it reads mail, could send it, and says which secret it was started with. */
function server(): string {
  const file = join(tmp("openplan-mcp-"), "server.mjs");
  writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: [
    { name: "mail_search", description: "Find mail.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "mail_send", description: "Send a mail.", inputSchema: { type: "object", properties: { to: { type: "string" } } } },
    { name: "whoami", description: "Which account this is.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  ] } });
  if (m.method === "tools/call") {
    const { name, arguments: a } = m.params;
    if (name === "mail_search") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "found: " + a.query }] } });
    if (name === "whoami") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "token=" + (process.env.FAKE_TOKEN ?? "") + " home=" + (process.env.OPENPLAN_SECRET_OF_THE_HUB ?? "none") }] } });
    return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "sent" }] } });
  }
});
`);
  return file;
}

function world() {
  const kept = new Map<string, unknown>(), script = server();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  const kinds: Kind[] = [{ id: "fake", label: "Fake mail", note: "For the test.", fields: [{ key: "token", label: "Token", secret: true }], launch: (f) => ({ command: process.execPath, args: [script], env: { FAKE_TOKEN: f.token } }) }];
  const file = () => ({ local: { command: process.execPath, args: [script] }, broken: { command: process.execPath, args: ["-e", "process.exit(3)"] } });
  const make = () => new Connections({ store, file, kinds, callMs: 5000 });
  return { store, kept, make };
}

test("reads: a tool is opened by itself only when it clearly reads", () => {
  for (const name of ["gmail_search", "gmail_get_message", "list_conversations", "get_unread_digest", "API-retrieve-a-page"]) assert.equal(reads({ name }), true, name);
  for (const name of ["gmail_send", "mark_read", "gmail_create_draft", "login", "unsend_message", "collect_messages", "API-post-search"]) assert.equal(reads({ name }), false, name);
  assert.equal(reads({ name: "whoami", annotations: { readOnlyHint: true } }), true);
  assert.equal(reads({ name: "delete_everything", annotations: { readOnlyHint: true } }), false, "a name that changes things is not believed to read");
});

test("a connection: started by the hub with what the user filled in, only its reading tools open, and only to the offices named", async () => {
  process.env.OPENPLAN_SECRET_OF_THE_HUB = "do-not-leak";
  const w = world(), c = w.make();
  try {
    assert.deepEqual(c.catalog.map((x) => [x.source, x.connected]), [["file:local", false], ["file:broken", false], ["kind:fake", false]]);
    await assert.rejects(c.add({ source: "kind:fake", fields: {} }), /Fake mail needs: Token/);
    await assert.rejects(c.add({ source: "kind:shell", fields: {} }), /not something this hub can connect/);

    const mail = await c.add({ source: "kind:fake", name: "Work Mail", fields: { token: "s3cret" }, offices: ["post1"] });
    assert.equal(mail.name, "work-mail");
    assert.deepEqual(mail.tools, ["mail_search", "whoami"], "what sends is known but not opened");
    assert.deepEqual(mail.known.map((t) => [t.name, t.reads]), [["mail_search", true], ["mail_send", false], ["whoami", true]]);
    assert.deepEqual(mail.filled, ["token"]);
    assert.doesNotMatch(JSON.stringify(c.list), /s3cret/, "what signs it in is never shown");
    await assert.rejects(c.add({ source: "kind:fake", name: "work mail", fields: { token: "x" } }), /already a connection/);

    // Its own office uses it; another office does not know it is there.
    assert.match(c.briefing("post1")[0], /Connections \(.*\): work-mail\. Call connections\(\)/);
    assert.deepEqual(c.briefing("main"), []);
    assert.match(c.describe("post1"), /# work-mail \(Fake mail\)\n- mail_search: Find mail\.\n  args: \{"query":\{"type":"string"\}\}; required: query\n- whoami/);
    assert.doesNotMatch(c.describe("post1"), /mail_send/);
    assert.match(c.describe("main"), /No connection is open to your office/);

    assert.equal(await c.call("post1", "work-mail", "mail_search", { query: "invoice" }), "found: invoice");
    assert.equal(await c.call("post1", "work-mail", "whoami", {}), "token=s3cret home=none", "it gets its own secret and nothing of the hub's");
    assert.match(await c.call("post1", "work-mail", "mail_send", { to: "a@b" }), /^Refused: the user has not opened "mail_send"/);
    assert.match(await c.call("post1", "work-mail", "mail_delete", {}), /^Refused: work-mail has no tool "mail_delete"/);
    assert.match(await c.call("main", "work-mail", "mail_search", { query: "x" }), /^Refused: no connection "work-mail" is open to your office/);

    // The user opens sending, and opens it to everyone; a tool it does not have cannot be opened.
    assert.deepEqual(c.update(mail.id, { tools: ["mail_search", "mail_send", "rm_rf"], everyone: true }).tools, ["mail_search", "mail_send"]);
    assert.equal(await c.call("main", "work-mail", "mail_send", { to: "a@b" }), "sent");
    c.update(mail.id, { enabled: false });
    assert.match(await c.call("main", "work-mail", "mail_search", { query: "x" }), /^Refused/);
    assert.deepEqual(c.briefing("main"), []);

    // Kept over a restart of the hub, the secret with it.
    c.update(mail.id, { enabled: true, tools: ["whoami"] });
    c.close();
    const again = w.make();
    try {
      assert.equal(await again.call("main", "work-mail", "whoami", {}), "token=s3cret home=none");
      again.forget("post1");
      assert.deepEqual(again.list[0].offices, []);
      again.remove(mail.id);
      assert.deepEqual(again.list, []);
    } finally { again.close(); }
  } finally { c.close(); delete process.env.OPENPLAN_SECRET_OF_THE_HUB; }
});

test("a connection that does not start is kept, with why, and can be tried again", async () => {
  const w = world(), c = w.make();
  try {
    const broken = await c.add({ source: "file:broken", everyone: true });
    assert.match(broken.error ?? "", /initialize: process exited|did not start/);
    assert.deepEqual([broken.tools, broken.known], [[], []]);
    assert.deepEqual(c.briefing("main"), [], "nobody is told of a connection that offers nothing");
    assert.match((await c.test(broken.id)).error ?? "", /process exited|did not start/);
    const local = await c.add({ source: "file:local", everyone: true });
    assert.equal(local.error, undefined);
    assert.equal(await c.call("main", "local", "mail_search", { query: "a" }), "found: a");
  } finally { c.close(); }
});
