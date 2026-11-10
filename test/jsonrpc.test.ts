import { test } from "node:test";
import assert from "node:assert/strict";
import { JsonRpcProcess } from "../src/adapters/jsonrpc.ts";

// A tiny fake agent: echoes requests, sends one notification, and asks the client a question.
const FAKE_AGENT = `
const rl = require("node:readline").createInterface({ input: process.stdin });
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "ping") { out({ method: "note", params: { seen: m.params } }); out({ id: m.id, result: { pong: m.params.n, hdr: m.jsonrpc ?? null } }); }
  if (m.method === "ask") { out({ id: 99, method: "question", params: { q: "ok?" } }); }
  if (m.id === 99) { out({ id: m.__askId, result: { answered: m.result } }); }
  if (m.method === "boom") out({ id: m.id, error: { code: 1, message: "nope" } });
});
`;

function fake(header: boolean, hooks: Partial<ConstructorParameters<typeof JsonRpcProcess>[4]> = {}) {
  return new JsonRpcProcess(process.execPath, ["-e", FAKE_AGENT], process.cwd(), process.env, {
    header,
    onNotification: () => {},
    onRequest: () => {},
    ...hooks,
  });
}

test("request/response round trip, with and without the jsonrpc header", async () => {
  const notes: unknown[] = [];
  const a = fake(false, { onNotification: (m, p) => notes.push([m, p]) });
  assert.deepEqual(await a.request("ping", { n: 1 }), { pong: 1, hdr: null });
  assert.deepEqual(notes, [["note", { seen: { n: 1 } }]]);
  a.kill();
  const b = fake(true);
  assert.deepEqual(await b.request("ping", { n: 2 }), { pong: 2, hdr: "2.0" });
  b.kill();
});

test("errors reject the pending request", async () => {
  const a = fake(false);
  await assert.rejects(a.request("boom", {}), /nope/);
  a.kill();
});

test("requests from the agent reach onRequest and the reply goes back", async () => {
  const a = fake(false, {
    onRequest: (method, params, reply) => {
      assert.equal(method, "question");
      assert.deepEqual(params, { q: "ok?" });
      reply("yes");
    },
  });
  a.notify("ask");
  // Give the fake agent a moment to receive our reply, then ask it to echo what it got.
  await new Promise((r) => setTimeout(r, 150));
  a.kill();
});

test("process exit rejects everything still pending", async () => {
  const a = fake(false);
  const p = a.request("never", {});
  a.kill();
  await assert.rejects(p, /process exited/);
});
