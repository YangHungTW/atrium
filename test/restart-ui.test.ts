// Office page hub-restart UI: placement inside Settings only, disabled explanations,
// confirmation dialog & 409 force retry, bootId auto-recovery, 60s timeout + Retry, and i18n.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

test("GET /api/hub/restart includes the computer name for its guidance; through a tunnel nothing is read", async () => {
  const dir = tmp("atrium-restart-view-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  const login = new Login(join(dir, "login.json"));
  const server: Server = createHubHttpServer({
    localAuth: "trust", hub, login, uploads,
    hosts: new Set(["127.0.0.1:4800", "office.example"]),
    hubUrl: "http://127.0.0.1:4800", port: 4800,
    isLocal: () => true,
  });
  try {
    const view = (host: string) => new Promise<{ status: number; json: any }>((done) => {
      const req = Object.assign(Readable.from([]), { method: "GET", url: "/api/hub/restart", headers: { host }, socket: { remoteAddress: "127.0.0.1" } });
      const r = {
        headersSent: false, statusCode: 200,
        setHeader() {},
        writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this; },
        end(data?: string | Buffer) { done({ status: this.statusCode, json: JSON.parse(String(data ?? "{}")) }); },
      };
      server.emit("request", req, r);
    });
    // Not started by launchd: it cannot restart itself, and the answer says where it runs.
    const res = await view("127.0.0.1:4800");
    assert.equal(res.status, 200);
    assert.equal(res.json.can, false);
    assert.equal(res.json.why, "not-launchd");
    assert.equal("lanUrls" in res.json, false);
    assert.ok(typeof res.json.computer === "string" && res.json.computer.length > 0);
    // Through a tunnel on this computer (a public name over loopback) nothing is read, this neither.
    const through = await view("office.example");
    assert.equal(through.status, 403);
    assert.equal(through.json.why, "proxy");
  } finally {
    store.close();
  }
});
