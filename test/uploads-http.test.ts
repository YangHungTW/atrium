// HTTP endpoints, security headers, auth rules, and /api/instruct attachment binding for uploads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads, type UploadLimits } from "../src/hub/uploads.ts";
import { createHubHttpServer, PAGE_CSP } from "../src/hub/server.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform, StartOptions } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  started?: StartOptions;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start(o: StartOptions) { this.started = o; this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);
const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n", "utf8");

async function setup(opts: { limits?: Partial<UploadLimits>; isLocal?: () => boolean; uploadIdleMs?: number } = {}) {
  const dataDir = tmp("atrium-http-data-");
  const projectsRoot = tmp("atrium-http-proj-");
  const postsRoot = tmp("atrium-http-posts-");
  mkdirSync(join(projectsRoot, "app"), { recursive: true });
  const store = new Store(join(dataDir, "atrium.sqlite"));
  const uploadsDir = join(dataDir, "uploads");
  const uploads = new Uploads({ dir: uploadsDir, store, limits: opts.limits });
  const login = new Login(join(dataDir, "login.json"));
  const hub = new Hub({
    store,
    uploads,
    projectsRoot,
    postsRoot,
    hubUrl: "http://127.0.0.1:0",
    officeScript: "/dev/null",
    createAdapter: (p) => new FakeAdapter(p),
  });
  hub.updateSettings({ taskTimeoutMin: 0 });
  const hosts = new Set<string>();
  const server = createHubHttpServer({
    hub,
    login,
    uploads,
    hosts,
    hubUrl: "http://127.0.0.1:0",
    isLocal: opts.isLocal ?? (() => true),
    uploadIdleMs: opts.uploadIdleMs,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  hosts.add(`localhost:${port}`);
  const base = `http://127.0.0.1:${port}`;
  const close = () => new Promise<void>((r) => {
    server.close(() => { store.close(); r(); });
    server.closeAllConnections();
  });
  return { hub, store, uploads, uploadsDir, login, server, port, base, close };
}

test("POST/GET/DELETE /api/uploads: happy paths, security headers, inline vs attachment", async () => {
  const env = await setup();
  try {
    // Upload PNG
    const upPng = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": encodeURIComponent("screenshot.png") },
      body: PNG_BYTES,
    });
    assert.equal(upPng.status, 200);
    const pngMeta = await upPng.json() as any;
    assert.match(pngMeta.id, /^[a-f0-9]{16}$/);
    assert.equal(pngMeta.name, "screenshot.png");
    assert.equal(pngMeta.mime, "image/png");
    assert.equal(pngMeta.size, PNG_BYTES.length);
    assert.equal("path" in pngMeta, false);

    // GET PNG -> inline + security headers
    const getPng = await fetch(`${env.base}/api/uploads/${pngMeta.id}`);
    assert.equal(getPng.status, 200);
    assert.equal(getPng.headers.get("content-type"), "image/png");
    assert.equal(getPng.headers.get("x-content-type-options"), "nosniff");
    assert.equal(getPng.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(getPng.headers.get("cache-control"), "private, no-store");
    assert.match(getPng.headers.get("content-disposition") ?? "", /^inline;/);
    assert.deepEqual(Buffer.from(await getPng.arrayBuffer()), PNG_BYTES);

    // Upload PDF -> attachment disposition
    const upPdf = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": encodeURIComponent("設計文件.pdf") },
      body: PDF_BYTES,
    });
    assert.equal(upPdf.status, 200);
    const pdfMeta = await upPdf.json() as any;
    assert.equal(pdfMeta.mime, "application/pdf");

    const getPdf = await fetch(`${env.base}/api/uploads/${pdfMeta.id}`);
    assert.equal(getPdf.status, 200);
    assert.equal(getPdf.headers.get("content-type"), "application/pdf");
    assert.equal(getPdf.headers.get("x-content-type-options"), "nosniff");
    assert.equal(getPdf.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.match(getPdf.headers.get("content-disposition") ?? "", /^attachment;/);
    assert.deepEqual(Buffer.from(await getPdf.arrayBuffer()), PDF_BYTES);

    // Upload TXT with UTF-8 filename -> attachment disposition
    const txtBytes = Buffer.from("需求內容\n第二行\n", "utf8");
    const upTxt = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": encodeURIComponent("需求規格.txt") },
      body: txtBytes,
    });
    assert.equal(upTxt.status, 200);
    const txtMeta = await upTxt.json() as any;
    const getTxt = await fetch(`${env.base}/api/uploads/${txtMeta.id}`);
    assert.equal(getTxt.status, 200);
    assert.match(getTxt.headers.get("content-disposition") ?? "", /^attachment;/);
    assert.deepEqual(Buffer.from(await getTxt.arrayBuffer()), txtBytes);

    // DELETE unattached upload
    const del = await fetch(`${env.base}/api/uploads/${txtMeta.id}`, { method: "DELETE" });
    assert.equal(del.status, 200);
    assert.equal((await fetch(`${env.base}/api/uploads/${txtMeta.id}`)).status, 404);
    assert.equal((await fetch(`${env.base}/api/uploads/nonexistent`, { method: "DELETE" })).status, 404);
    assert.equal((await fetch(`${env.base}/api/uploads/..%2Fsecret`)).status, 404);
  } finally {
    await env.close();
  }
});

test("POST /api/uploads errors: 400, 415, 413 (Content-Length & chunked), 507 quota, 408 timeout", async () => {
  const env = await setup({
    limits: { maxFileBytes: 128, maxTotalBytes: 200 },
    uploadIdleMs: 120,
  });
  try {
    // 400 missing X-Filename
    const noName = await fetch(`${env.base}/api/uploads`, { method: "POST", body: "hi" });
    assert.equal(noName.status, 400);

    // 400 invalid X-Filename encoding
    const badEnc = await fetch(`${env.base}/api/uploads`, { method: "POST", headers: { "x-filename": "%E0%A4%A" }, body: "hi" });
    assert.equal(badEnc.status, 400);

    // 415 disallowed extension
    for (const bad of ["evil.html", "icon.svg", "run.sh", "archive.zip"]) {
      const r = await fetch(`${env.base}/api/uploads`, { method: "POST", headers: { "x-filename": bad }, body: "<svg/>" });
      assert.equal(r.status, 415, `expected 415 for ${bad}`);
    }

    // 415 magic byte mismatch
    const fakePng = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "fake.png" },
      body: "not really a png",
    });
    assert.equal(fakePng.status, 415);

    // 413 oversized with Content-Length
    const bigCl = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "big.txt" },
      body: "a".repeat(200),
    });
    assert.equal(bigCl.status, 413);

    // 413 oversized with chunked streaming (no Content-Length)
    const bigChunkedStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({
        hostname: "127.0.0.1",
        port: env.port,
        path: "/api/uploads",
        method: "POST",
        headers: { "x-filename": "stream.txt", "transfer-encoding": "chunked" },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", () => {});
      req.write(Buffer.alloc(100, "x"));
      req.write(Buffer.alloc(100, "y"));
      req.end();
    });
    assert.equal(bigChunkedStatus, 413);

    // 507 quota exceeded: store and claim 120 bytes (cannot be reclaimed), then 100 bytes exceeds 200-byte quota
    await env.hub.hire({ platform: "claude", role: "manager" });
    const firstRes = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "a.txt" },
      body: "a".repeat(120),
    });
    assert.equal(firstRes.status, 200);
    const first = await firstRes.json() as any;
    const claimed = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hold quota", attachmentIds: [first.id] }),
    });
    assert.equal(claimed.status, 200);
    const overQuota = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "b.txt" },
      body: "b".repeat(100),
    });
    assert.equal(overQuota.status, 507);

    // 408 idle timeout on stalled stream, leaving no stray tmp files
    const timeoutStatus = await new Promise<number>((resolve) => {
      const req = httpRequest({
        hostname: "127.0.0.1",
        port: env.port,
        path: "/api/uploads",
        method: "POST",
        headers: { "x-filename": "slow.txt", "transfer-encoding": "chunked" },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", () => {});
      req.write("hello");
      // Intentionally never end() so server hits idle timeout
    });
    assert.equal(timeoutStatus, 408);
    // Only the single successful upload dir and empty .tmp should remain
    const tmpDir = join(env.uploadsDir, ".tmp");
    assert.equal(existsSync(tmpDir) ? readdirSync(tmpDir).length : 0, 0);
  } finally {
    await env.close();
  }
});

test("POST /api/instruct claims attachments, supports pure-attachment, strips path, and guards DELETE 409", async () => {
  const env = await setup({ limits: { maxPerMessage: 2 } });
  try {
    await env.hub.hire({ platform: "claude", role: "manager" });

    const up1 = await (await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "bug.png" },
      body: PNG_BYTES,
    })).json() as any;
    const up2 = await (await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "log.txt" },
      body: "stack trace here",
    })).json() as any;
    const up3 = await (await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "extra.txt" },
      body: "third",
    })).json() as any;

    // Invalid attachmentIds type -> 400
    const badType = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hi", attachmentIds: "not-array" }),
    });
    assert.equal(badType.status, 400);

    // Too many attachments (> maxPerMessage=2) -> 400
    const tooMany = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hi", attachmentIds: [up1.id, up2.id, up3.id] }),
    });
    assert.equal(tooMany.status, 400);

    // Non-existent upload id -> 404
    const missing = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hi", attachmentIds: ["0000000000000000"] }),
    });
    assert.equal(missing.status, 404);

    // Pure-attachment instruct (empty text) -> 200, title = first filename, body keeps header + newline, no host path exposed
    const pureRes = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "", attachmentIds: [up1.id] }),
    });
    assert.equal(pureRes.status, 200);
    const pureTask = await pureRes.json() as any;
    assert.equal(pureTask.title, "bug.png");
    assert.equal(pureTask.body, "# Instruction from the user\n");
    assert.deepEqual(pureTask.attachments, [{ id: up1.id, name: "bug.png", mime: "image/png", size: PNG_BYTES.length }]);
    assert.equal("path" in pureTask.attachments[0], false);

    // Reusing already-claimed upload id -> 409
    const reuse = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "again", attachmentIds: [up1.id] }),
    });
    assert.equal(reuse.status, 409);

    // Deleting already-attached upload -> 409
    const delAttached = await fetch(`${env.base}/api/uploads/${up1.id}`, { method: "DELETE" });
    assert.equal(delAttached.status, 409);

    // Text + attachment instruct -> 200
    const withTextRes = await fetch(`${env.base}/api/instruct`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "請看這份 log", attachmentIds: [up2.id] }),
    });
    assert.equal(withTextRes.status, 200);
    const withTextTask = await withTextRes.json() as any;
    assert.equal(withTextTask.title, "請看這份 log");
    assert.equal(withTextTask.body, "# Instruction from the user\n請看這份 log");
    assert.equal(withTextTask.attachments.length, 1);
    assert.equal(withTextTask.attachments[0].id, up2.id);
    assert.equal("path" in withTextTask.attachments[0], false);
  } finally {
    await env.close();
  }
});

test("remote auth, CSRF Origin, GET / CSP img-src blob:, and 1 MB JSON body cap", async () => {
  const env = await setup({ isLocal: () => false });
  try {
    env.login.setPassword("secret-pass");
    env.login.setOpen(true);

    // Unauthenticated remote requests -> 401
    assert.equal((await fetch(`${env.base}/api/uploads`, { method: "POST", headers: { "x-filename": "a.txt" }, body: "hi" })).status, 401);
    assert.equal((await fetch(`${env.base}/api/uploads/0123456789abcdef`)).status, 401);
    assert.equal((await fetch(`${env.base}/api/uploads/0123456789abcdef`, { method: "DELETE" })).status, 401);

    // Cross-site Origin refused -> 403
    assert.equal((await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { "x-filename": "a.txt", origin: "https://evil.example" },
      body: "hi",
    })).status, 403);

    // Remote sign-in
    const signIn = await fetch(`${env.base}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "secret-pass" }),
    });
    assert.equal(signIn.status, 200);
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0];
    assert.ok(cookie.startsWith("atrium_session="));

    // Signed-in remote user CAN upload, fetch, and delete (not restricted to local-only)
    const up = await fetch(`${env.base}/api/uploads`, {
      method: "POST",
      headers: { cookie, "x-filename": "remote.png" },
      body: PNG_BYTES,
    });
    assert.equal(up.status, 200);
    const meta = await up.json() as any;

    const dl = await fetch(`${env.base}/api/uploads/${meta.id}`, { headers: { cookie } });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get("content-security-policy"), "default-src 'none'; sandbox");

    const del = await fetch(`${env.base}/api/uploads/${meta.id}`, { method: "DELETE", headers: { cookie } });
    assert.equal(del.status, 200);

    // GET / CSP allows img-src 'self' blob: without loosening other directives
    const page = await fetch(`${env.base}/`, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("content-security-policy"), PAGE_CSP);
    assert.match(PAGE_CSP, /img-src 'self' blob:/);
    assert.match(PAGE_CSP, /default-src 'none'/);
    assert.match(PAGE_CSP, /base-uri 'none'/);
    assert.match(PAGE_CSP, /form-action 'none'/);

    // JSON body > 1 MB rejected with 413
    const hugeJson = Buffer.from(JSON.stringify({ text: "x".repeat(1024 * 1024 + 64) }));
    const tooBigJsonStatus = await new Promise<number>((resolve) => {
      const req = httpRequest({
        hostname: "127.0.0.1",
        port: env.port,
        path: "/api/instruct",
        method: "POST",
        headers: { cookie, "content-type": "application/json", "content-length": String(hugeJson.length) },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", () => {});
      req.end(hugeJson);
    });
    assert.equal(tooBigJsonStatus, 413);
  } finally {
    await env.close();
  }
});
