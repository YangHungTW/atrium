// The office MCP bridge while the hub restarts: a call that cannot reach the hub is tried again
// every second until the hub is back (at most a while), so a report is not lost; an answer of the
// hub's, whatever its status, is passed on as it is and never sent twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const BRIDGE = fileURLToPath(new URL("../src/hub/office-mcp.ts", import.meta.url));

/** A free port, closed again: nothing listens on it until the test says so. */
async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** A stand-in hub on `port`: counts the office calls and answers each with `status` and `body`. */
function hub(port: number, status = 200, body: unknown = { result: "Recorded. Finish your reply and stop." }) {
  const calls: { path: string; body: any }[] = [];
  const server: Server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      calls.push({ path: req.url ?? "", body: JSON.parse(data || "{}") });
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
  });
  const listening = new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  return { calls, listening, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) };
}

/** Call one office tool through the bridge, as an agent would; resolves with its text and how long it took. */
async function call(port: number, waitMs?: number): Promise<{ text: string; ms: number }> {
  const child = spawn(process.execPath, [BRIDGE], {
    env: { ...process.env, ATRIUM_HUB_URL: `http://127.0.0.1:${port}`, ATRIUM_AGENT_ID: "agent-1", ATRIUM_ROLE: "worker", ...(waitMs ? { ATRIUM_HUB_WAIT_MS: String(waitMs) } : {}) },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const at = Date.now();
  const lines = createInterface({ input: child.stdout! });
  const answer = new Promise<string>((resolve) => lines.on("line", (line) => { const m = JSON.parse(line); if (m.id === 1) resolve(m.result.content[0].text); }));
  child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report_done", arguments: { summary: "done" } } }) + "\n");
  const text = await answer;
  child.kill();
  return { text, ms: Date.now() - at };
}

test("the hub comes up 3 s late: the call is tried again until it gets through, once", async () => {
  const port = await freePort();
  const late = new Promise<ReturnType<typeof hub>>((r) => setTimeout(() => r(hub(port)), 3000));
  const { text, ms } = await call(port);
  const h = await late;
  try {
    assert.equal(text, "Recorded. Finish your reply and stop.");
    assert.ok(ms >= 2900, `waited for the hub (${ms} ms)`);
    assert.equal(h.calls.length, 1, "sent once it could be");
    assert.deepEqual(h.calls[0], { path: "/api/office/report_done", body: { agentId: "agent-1", args: { summary: "done" } } });
  } finally { await h.close(); }
});

test("an answer of the hub's is passed on as it is and never sent again, whatever its status", async () => {
  for (const [status, body, said] of [[403, { error: "only on the computer the office runs on" }, /only on the computer the office runs on/], [500, { error: "boom" }, /boom/]] as const) {
    const port = await freePort(), h = hub(port, status, body);
    await h.listening;
    try {
      const { text } = await call(port);
      assert.match(text, said);
      await new Promise((r) => setTimeout(r, 1500));
      assert.equal(h.calls.length, 1, `${status}: sent once`);
    } finally { await h.close(); }
  }
});

test("a hub that does not come back: the call ends with an error after the wait, not never", async () => {
  const port = await freePort();
  const { text, ms } = await call(port, 2500);
  assert.match(text, /^office tool failed: the hub could not be reached for 3 s \(ECONNREFUSED\)/);
  assert.ok(ms >= 1500 && ms < 6000, `gave up after the wait (${ms} ms)`);
});

test("by default the bridge waits a minute for the hub, and only for what never reached it", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(BRIDGE, "utf8");
  assert.match(src, /: 60_000;/);
  assert.match(src, /const HUB_RETRY_MS = 1000;/);
  // A connection that broke after the request went out is not sent again: the hub may have done it.
  assert.doesNotMatch(src, /"ECONNRESET"|"EPIPE"/);
});
