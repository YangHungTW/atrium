// GET /api/live: which hub events a page is told of, a burst told once, the cap, and the hub serving it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ServerResponse } from "node:http";
import { Live, kindsOf } from "../src/hub/live.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

/** A response that keeps what was written. */
function stream() {
  const r = { status: 0, headers: {} as Record<string, string>, text: "", ended: false, close: () => {} };
  const res = {
    writeHead(status: number, headers: Record<string, string>) { r.status = status; r.headers = headers; return res; },
    write(s: string) { r.text += s; return true; },
    end() { r.ended = true; },
  } as unknown as ServerResponse;
  return { r, res, onClose: (fn: () => void) => { r.close = fn; } };
}
const changed = (text: string) => [...text.matchAll(/event: changed\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]));

test("live: what each hub event makes a page fetch again", () => {
  assert.deepEqual(kindsOf({ type: "said", said: {} } as never), ["reports"]);
  assert.deepEqual(kindsOf({ type: "task", task: {} } as never), ["state", "needs"]);
  assert.deepEqual(kindsOf({ type: "plan", plan: {} } as never), ["state", "needs"]);
  assert.deepEqual(kindsOf({ type: "branches" } as never), ["state", "needs"]);
  assert.deepEqual(kindsOf({ type: "question_resolved", id: "q" } as never), ["state", "needs"]);
  assert.deepEqual(kindsOf({ type: "agent", employeeId: "e", event: { type: "status", status: "working" } } as never), ["state"]);
  assert.deepEqual(kindsOf({ type: "agent", employeeId: "e", event: { type: "tool", name: "Bash", state: "started" } } as never), ["state"]);
  for (const quiet of ["text", "usage", "limits", "log"]) assert.deepEqual(kindsOf({ type: "agent", employeeId: "e", event: { type: quiet } } as never), [], quiet);
  assert.deepEqual(kindsOf({ type: "spend", spend: {} } as never), []);
  assert.deepEqual(kindsOf({ type: "snapshot" } as never), ["state", "needs", "reports"]);
});

test("live: a page is greeted with the boot id; a burst of events is one message; a closed page is told nothing more", async () => {
  const live = new Live({ gather: 20, bootId: "boot-1" });
  try {
    const a = stream(), b = stream();
    assert.equal(live.add(a.res, a.onClose), true);
    assert.equal(live.add(b.res, b.onClose), true);
    assert.equal(a.r.status, 200);
    assert.equal(a.r.headers["content-type"], "text/event-stream");
    assert.match(a.r.text, /^retry: 3000\nevent: hello\ndata: \{"bootId":"boot-1"\}\n\n/);
    live.event({ type: "task", task: {} } as never);
    live.event({ type: "said", said: {} } as never);
    live.event({ type: "agent", employeeId: "e", event: { type: "log", message: "x" } } as never);
    assert.deepEqual(changed(a.r.text), [], "gathered, not told yet");
    await new Promise((r) => setTimeout(r, 40));
    assert.deepEqual(changed(a.r.text), [["needs", "reports", "state"]]);
    assert.deepEqual(changed(b.r.text), [["needs", "reports", "state"]]);
    b.r.close();
    assert.equal(live.listening, 1);
    live.event({ type: "said", said: {} } as never);
    live.flush();
    assert.deepEqual(changed(a.r.text), [["needs", "reports", "state"], ["reports"]]);
    assert.equal(changed(b.r.text).length, 1);
    // what no page shows is not told at all
    live.event({ type: "spend", spend: {} } as never);
    live.flush();
    assert.equal(changed(a.r.text).length, 2);
  } finally {
    live.close();
  }
});

test("live: no more than `max` pages listen; the next is refused", () => {
  const live = new Live({ max: 1 });
  try {
    const a = stream(), b = stream();
    assert.equal(live.add(a.res, a.onClose), true);
    assert.equal(live.add(b.res, b.onClose), false);
    assert.equal(b.r.status, 0, "nothing written: the caller answers 429");
  } finally {
    live.close();
  }
});

test("live: the hub serves GET /api/live as a stream that a change in the office reaches", async () => {
  const dir = tmp("atrium-live-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const server = createHubHttpServer({ localAuth: "trust", hub, login, uploads, hosts: new Set(["127.0.0.1:4800"]), hubUrl: "http://127.0.0.1:4800", port: 4800, boot: { bootId: "b-9", pid: 1, startedAt: 1 } });
  try {
    const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/live", headers: { host: "127.0.0.1:4800" }, socket: { remoteAddress: "127.0.0.1" } });
    const got = { status: 0, text: "" };
    const res = {
      statusCode: 200, headersSent: false,
      setHeader() {}, getHeader() { return undefined; },
      writeHead(status: number) { got.status = status; this.headersSent = true; return this; },
      write(s: string) { got.text += s; return true; },
      end() {},
    };
    server.emit("request", req, res);
    for (let i = 0; i < 50 && !got.text; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(got.status, 200);
    assert.match(got.text, /event: hello\ndata: \{"bootId":"b-9"\}/);
    hub.saveOffice({ name: "lab", projects: [] } as never);
    for (let i = 0; i < 100 && !/event: changed/.test(got.text); i++) await new Promise((r) => setTimeout(r, 10));
    assert.match(got.text, /event: changed\ndata: \["needs","state"\]/);
    req.emit("close");
  } finally {
    server.close();
    store.close();
  }
});
