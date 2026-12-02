// Uploaded attachments: streaming storage, filename sanitization, type/magic-byte validation,
// path-traversal protection, HEIC conversion, quota enforcement, expiration cleanup, and SQLite migration.
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../src/hub/store.ts";
import {
  DEFAULT_UPLOAD_LIMITS,
  SUPPORTED_TYPES_SUMMARY,
  UPLOAD_ID_RE,
  UploadError,
  Uploads,
  detectRasterImage,
  isValidUploadId,
  matchesMagicBytes,
  sanitizeFilename,
  uploadLimitsFromEnv,
  type UploadsOptions,
} from "../src/hub/uploads.ts";
import type { Plan, Task } from "../src/core/types.ts";
import { tmp } from "./repo.ts";

// Minimal valid magic-byte payloads for each binary format.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake-png-body")]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake-jpg-body")]);
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.from([0, 0, 0, 0]), Buffer.from("mif1heic")]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

async function* chunksOf(buf: Buffer, chunkSize = 8): AsyncGenerator<Buffer> {
  for (let i = 0; i < buf.length; i += chunkSize) yield buf.subarray(i, i + chunkSize);
}

function makeUploads(opts?: Partial<UploadsOptions>) {
  const root = tmp("atrium-uploads-");
  const dataDir = join(root, "data");
  mkdirSync(dataDir, { recursive: true });
  const dir = join(dataDir, "uploads");
  const store = opts?.store ?? new Store(join(dataDir, "atrium.sqlite"));
  const uploads = new Uploads({ dir, store, sipsBin: null, ...opts });
  return { root, dir, store, uploads };
}

function listLeftovers(dir: string): string[] {
  const found: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else found.push(p);
    }
  };
  walk(dir);
  return found;
}

test("uploads: stores valid files under data/uploads/<16-hex>/<safeName> locked read-only (0500/0400) while DELETE and cleanup still remove them", async () => {
  const { dir, uploads, store } = makeUploads();
  const png = await uploads.saveStream(chunksOf(PNG), "截圖 (1).png");
  assert.match(png.id, UPLOAD_ID_RE);
  assert.equal(png.safeName, "截圖_1.png");
  assert.equal(png.mime, "image/png");
  assert.equal(png.size, PNG.length);
  assert.equal(png.relPath, join(png.id, "截圖_1.png"));

  const resolved = uploads.resolve(png.id);
  assert.ok(resolved);
  assert.equal(resolved.path, join(dir, png.id, "截圖_1.png"));
  assert.deepEqual(readFileSync(resolved.path), PNG);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(resolved.path).mode & 0o777, 0o400);
  assert.equal(statSync(dirname(resolved.path)).mode & 0o777, 0o500);

  // Actual write-protection effect (when not running as root): overwriting the stored file
  // or creating a new file in its <id> directory both fail with permission error.
  if (typeof process.getuid !== "function" || process.getuid() !== 0) {
    assert.throws(() => writeFileSync(resolved.path, "tamper"), (err: any) => err?.code === "EACCES" || err?.code === "EPERM");
    assert.deepEqual(readFileSync(resolved.path), PNG);
    const sibling = join(dirname(resolved.path), "extra.txt");
    assert.throws(() => writeFileSync(sibling, "new"), (err: any) => err?.code === "EACCES" || err?.code === "EPERM");
    assert.equal(existsSync(sibling), false);
  }

  // Two uploads with the same name never collide.
  const png2 = await uploads.saveStream(chunksOf(PNG), "截圖 (1).png");
  assert.notEqual(png2.id, png.id);
  assert.notEqual(uploads.resolve(png2.id)!.path, resolved.path);

  // Other whitelisted formats (JPG, GIF, WEBP, PDF, Markdown, JSON, DOCX) are accepted.
  for (const [name, buf, mime] of [
    ["photo.JPG", JPG, "image/jpeg"],
    ["anim.gif", GIF, "image/gif"],
    ["pic.webp", WEBP, "image/webp"],
    ["spec.pdf", PDF, "application/pdf"],
    ["notes.md", Buffer.from("# hi\n"), "text/markdown"],
    ["data.json", Buffer.from('{"a":1}'), "application/json"],
    ["patch.diff", Buffer.from("--- a\n+++ b\n"), "text/x-diff"],
    ["report.docx", Buffer.from("PK\x03\x04dummy"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ] as const) {
    const rec = await uploads.saveStream(chunksOf(buf), name);
    assert.equal(rec.mime, mime, name);
    assert.ok(uploads.resolve(rec.id), name);
  }
  assert.equal(store.listUploads().length, 10);

  // data/ is gitignored so DATA_DIR/uploads stays outside any project git working tree.
  const gitignore = readFileSync(fileURLToPath(new URL("../.gitignore", import.meta.url)), "utf8");
  assert.match(gitignore, /^data\/$/m);
});

test("uploads: rejects oversized files, mid-stream aborts, and empty files without leaving partial files", async () => {
  const { dir, uploads, store } = makeUploads({ limits: { maxFileBytes: 64 } });

  // Rejected early via Content-Length hint.
  await assert.rejects(
    uploads.saveStream(chunksOf(Buffer.alloc(100, 0x61)), "big.txt", { contentLength: 100 }),
    (err: any) => err instanceof UploadError && err.status === 413,
  );
  assert.deepEqual(listLeftovers(dir), []);

  // Rejected mid-stream when Content-Length is absent or lied about.
  await assert.rejects(
    uploads.saveStream(chunksOf(Buffer.alloc(100, 0x61), 16), "big2.txt"),
    (err: any) => err instanceof UploadError && err.status === 413,
  );
  assert.deepEqual(listLeftovers(dir), []);

  // Interrupted stream cleans up its partial file.
  async function* brokenStream(): AsyncGenerator<Buffer> {
    yield Buffer.from("partial ");
    throw new Error("connection reset");
  }
  await assert.rejects(uploads.saveStream(brokenStream(), "aborted.txt"), /connection reset/);
  assert.deepEqual(listLeftovers(dir), []);

  // Empty file is rejected cleanly.
  await assert.rejects(
    uploads.saveStream(chunksOf(Buffer.alloc(0)), "empty.txt"),
    (err: any) => err instanceof UploadError && err.status === 400,
  );
  assert.deepEqual(listLeftovers(dir), []);
  assert.equal(store.listUploads().length, 0);
});

test("uploads: rejects disallowed extensions and mismatched magic bytes with no leftovers", async () => {
  const { dir, uploads } = makeUploads();

  for (const bad of ["index.html", "icon.svg", "run.sh", "app.exe", "bundle.zip", "archive.tar.gz", "script.js", "noext"]) {
    await assert.rejects(
      uploads.saveStream(chunksOf(Buffer.from("hello")), bad),
      (err: any) => err instanceof UploadError && err.status === 415,
      bad,
    );
  }

  // Magic-byte mismatches for raster images and PDF.
  for (const [name, content] of [
    ["fake.png", Buffer.from("<html>not a png</html>")],
    ["fake.jpg", Buffer.from("plain text")],
    ["fake.gif", Buffer.from("PNG89a")],
    ["fake.webp", Buffer.from("RIFF\x00\x00\x00\x00WAVE")],
    ["fake.heic", Buffer.from("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00")],
    ["fake.pdf", Buffer.from("not really a pdf")],
  ] as const) {
    await assert.rejects(
      uploads.saveStream(chunksOf(content), name),
      (err: any) => err instanceof UploadError && err.status === 415,
      name,
    );
  }
  assert.equal(matchesMagicBytes("png", PNG), true);
  assert.equal(matchesMagicBytes("pdf", PDF), true);
  assert.equal(matchesMagicBytes("heic", HEIC), true);
  assert.deepEqual(listLeftovers(dir), []);
});

test("uploads: sanitizes malicious filenames and blocks invalid ids and path traversal", async () => {
  assert.equal(sanitizeFilename("../x"), "x");
  assert.equal(sanitizeFilename("../../etc/passwd"), "passwd");
  assert.equal(sanitizeFilename("C:\\Users\\alice\\evil:name.png"), "evil_name.png");
  assert.equal(sanitizeFilename("..."), "file");
  assert.equal(sanitizeFilename(".."), "file");
  assert.equal(sanitizeFilename(""), "file");
  assert.equal(sanitizeFilename(".hidden.txt"), "hidden.txt");
  assert.equal(sanitizeFilename("foo\x00bar\x1f.md"), "foobar.md");
  // Unicode NFC normalization + Traditional Chinese preserved.
  assert.equal(sanitizeFilename("e\u0301_規格書.pdf"), "\u00e9_規格書.pdf");
  // Overlong name truncated to <= 80 chars while keeping the extension.
  const longName = sanitizeFilename("a".repeat(120) + ".png");
  assert.ok(longName.length <= 80, `length was ${longName.length}`);
  assert.ok(longName.endsWith(".png"));

  const { dir, uploads, store } = makeUploads();
  const saved = await uploads.saveStream(chunksOf(PNG), "../../secret/../pic.png");
  const hit = uploads.resolve(saved.id);
  assert.ok(hit);
  assert.ok(hit.path.startsWith(resolve(dir) + "/"));
  assert.equal(saved.safeName, "pic.png");

  // Invalid ids never resolve anything.
  for (const badId of ["", "../etc/passwd", "../../x", "0123456789abcdef0", "ABCDEF0123456789", "0123456789abcdeg", "short"]) {
    assert.equal(isValidUploadId(badId), false, badId);
    assert.equal(uploads.resolve(badId), undefined, badId);
  }

  // Defense-in-depth: even a tampered DB relPath escaping uploads dir is blocked.
  const outside = join(dirname(dir), "escape.txt");
  writeFileSync(outside, "secret");
  store.saveUpload({
    id: "0123456789abcdef",
    name: "escape.txt",
    safeName: "escape.txt",
    mime: "text/plain",
    size: 6,
    relPath: "../escape.txt",
    createdAt: Date.now(),
  });
  assert.equal(uploads.resolve("0123456789abcdef"), undefined);
});

test("uploads: HEIC converts to JPG when converter is available, and keeps HEIC when absent", async () => {
  // Without sips: keeps original HEIC.
  const noSips = makeUploads({ sipsBin: null });
  const raw = await noSips.uploads.saveStream(chunksOf(HEIC), "IMG_001.HEIC");
  assert.equal(raw.mime, "image/heic");
  assert.equal(raw.safeName, "IMG_001.heic");
  assert.deepEqual(readFileSync(noSips.uploads.resolve(raw.id)!.path), HEIC);

  // With converter (e.g. macOS sips): converts to JPG and stores as JPG.
  const withSips = makeUploads({
    convertHeic: (_src, dst) => {
      writeFileSync(dst, JPG);
      return true;
    },
  });
  const converted = await withSips.uploads.saveStream(chunksOf(HEIC), "IMG_001.HEIC");
  assert.equal(converted.mime, "image/jpeg");
  assert.equal(converted.safeName, "IMG_001.jpg");
  assert.equal(converted.name, "IMG_001.jpg");
  assert.equal(converted.size, JPG.length);
  const hit = withSips.uploads.resolve(converted.id)!;
  assert.ok(hit.path.endsWith(".jpg"));
  assert.deepEqual(readFileSync(hit.path), JPG);
  // Original .heic temp file is gone.
  assert.equal(listLeftovers(withSips.dir).length, 1);

  // On macOS with /usr/bin/sips, exercise real HEIC -> JPEG conversion end-to-end.
  if (process.platform === "darwin" && existsSync("/usr/bin/sips")) {
    const scratch = tmp("atrium-sips-");
    const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    writeFileSync(join(scratch, "in.png"), png1x1);
    execFileSync("/usr/bin/sips", ["-s", "format", "heic", join(scratch, "in.png"), "--out", join(scratch, "in.heic")], { stdio: "ignore" });
    const realHeic = readFileSync(join(scratch, "in.heic"));
    const real = makeUploads({ sipsBin: "/usr/bin/sips" });
    const rec = await real.uploads.saveStream(chunksOf(realHeic), "real-photo.heic");
    assert.equal(rec.mime, "image/jpeg");
    assert.equal(rec.safeName, "real-photo.jpg");
    const bytes = readFileSync(real.uploads.resolve(rec.id)!.path);
    assert.equal(matchesMagicBytes("jpg", bytes), true);
  }
});

test("uploads: claim enforces per-message cap, prevents deleting attached files, and quota reclaims expired/unreferenced before rejecting", async () => {
  let now = 1_000_000;
  const { uploads, store } = makeUploads({
    now: () => now,
    limits: { maxFileBytes: 500, maxPerMessage: 2, maxTotalBytes: 1000, orphanTtlMs: 24 * 3600_000, retentionMs: 30 * 24 * 3600_000 },
  });

  const a = await uploads.saveStream(chunksOf(Buffer.alloc(400, 0x61)), "a.txt");
  const b = await uploads.saveStream(chunksOf(Buffer.alloc(200, 0x62)), "b.txt");
  const c = await uploads.saveStream(chunksOf(Buffer.alloc(100, 0x63)), "c.txt");

  // Exceeding maxPerMessage is rejected.
  assert.throws(() => uploads.claim([a.id, b.id, c.id], "task-1"), (err: any) => err instanceof UploadError && err.status === 400);

  // Claim a and b for an active task; c stays unreferenced.
  const attached = uploads.claim([a.id, b.id], "task-1");
  assert.equal(attached.length, 2);
  assert.equal(attached[0].path, uploads.resolve(a.id)!.path);
  store.saveTask({
    id: "task-1", title: "active", body: "active", assigneeId: "e1", status: "running",
    createdBy: "user", cwd: "/tmp", attachments: attached, createdAt: now, updatedAt: now,
  });

  // Attached file cannot be deleted via removeUnattached, nor claimed by another task.
  assert.throws(() => uploads.removeUnattached(a.id), (err: any) => err instanceof UploadError && err.status === 409);
  assert.throws(() => uploads.claim([a.id], "task-2"), (err: any) => err instanceof UploadError && err.status === 409);

  // Quota is 1000: currently 400 (a, attached) + 200 (b, attached) + 100 (c, unreferenced) = 700.
  // Uploading 350 bytes needs 1050 > 1000 -> evicts unreferenced c (100) -> 600 + 350 = 950 <= 1000 -> succeeds!
  const d = await uploads.saveStream(chunksOf(Buffer.alloc(350, 0x64)), "d.txt");
  assert.equal(uploads.resolve(c.id), undefined, "unreferenced c evicted to make room");
  assert.ok(uploads.resolve(d.id));

  // Uploading 450 bytes would need 600 (active attached) + 450 = 1050 > 1000 even after evicting d -> refused with 507, and d is untouched!
  await assert.rejects(
    uploads.saveStream(chunksOf(Buffer.alloc(450, 0x65)), "e.txt"),
    (err: any) => err instanceof UploadError && err.status === 507,
  );
  assert.ok(uploads.resolve(d.id), "pending unreferenced file is not deleted when upload still cannot fit");

  // Unattached file can be explicitly removed.
  assert.equal(uploads.removeUnattached(d.id), true);
  assert.equal(uploads.resolve(d.id), undefined);
});

test("uploads: cleanup removes orphans after 24h and ended-task files after 30d, keeps active tasks/plans, and throttles to once per hour", async () => {
  const HOUR = 3600_000;
  const DAY = 24 * HOUR;
  let now = 10 * DAY;
  const { uploads, store } = makeUploads({ now: () => now });

  const orphan = await uploads.saveStream(chunksOf(Buffer.from("orphan")), "orphan.txt");
  const activeFile = await uploads.saveStream(chunksOf(Buffer.from("active")), "active.txt");
  const doneFile = await uploads.saveStream(chunksOf(Buffer.from("done")), "done.txt");
  const activePlanFile = await uploads.saveStream(chunksOf(Buffer.from("plan")), "plan.txt");

  const attActive = uploads.claim([activeFile.id], "t-active");
  const attDone = uploads.claim([doneFile.id], "t-done");
  const attPlan = uploads.claim([activePlanFile.id], "t-plan-root");

  const mkTask = (id: string, status: Task["status"], updatedAt: number, attachments?: Task["attachments"]): Task => ({
    id, title: id, body: id, assigneeId: "e1", status, createdBy: "user", cwd: "/tmp", attachments, createdAt: now, updatedAt,
  });
  store.saveTask(mkTask("t-active", "running", now, attActive));
  store.saveTask(mkTask("t-done", "done", now + 2 * DAY, attDone));
  store.saveTask(mkTask("t-plan-root", "done", now + 1 * DAY, attPlan));
  const runningPlan: Plan = {
    id: "p-1", title: "Plan", proposedBy: "m1", forTask: "t-plan-root",
    items: [], status: "running", createdAt: now, updatedAt: now + 1 * DAY,
  };
  store.savePlan(runningPlan);

  // At +23h: nothing expired yet.
  now += 23 * HOUR;
  assert.deepEqual(uploads.cleanup(), { deleted: 0, freedBytes: 0, skipped: false });
  assert.ok(uploads.resolve(orphan.id));

  // At +23.5h (30 min later): throttled!
  now += 30 * 60_000;
  assert.deepEqual(uploads.cleanup(), { deleted: 0, freedBytes: 0, skipped: true });

  // At +24h + 1min: throttle elapsed -> orphan deleted, attached files stay.
  now += 31 * 60_000;
  const r1 = uploads.cleanup();
  assert.equal(r1.skipped, false);
  assert.equal(r1.deleted, 1);
  assert.equal(uploads.resolve(orphan.id), undefined);
  assert.ok(uploads.resolve(activeFile.id));
  assert.ok(uploads.resolve(doneFile.id));
  assert.ok(uploads.resolve(activePlanFile.id));

  // At +31d (only 29d after t-done ended at +2d): t-done still retained!
  now = 10 * DAY + 31 * DAY;
  assert.equal(uploads.cleanup().deleted, 0);
  assert.ok(uploads.resolve(doneFile.id));

  // At +33d (31d after t-done ended): t-done deleted, while running task and running plan files are NOT deleted!
  now = 10 * DAY + 33 * DAY;
  const r2 = uploads.cleanup();
  assert.equal(r2.deleted, 1);
  assert.equal(uploads.resolve(doneFile.id), undefined);
  assert.ok(uploads.resolve(activeFile.id), "running task attachment is never deleted");
  assert.ok(uploads.resolve(activePlanFile.id), "running plan attachment is never deleted");

  // Once the plan finishes, retention counts from the plan's updatedAt.
  store.savePlan({ ...runningPlan, status: "done", updatedAt: now });
  now += 29 * DAY;
  assert.equal(uploads.cleanup().deleted, 0);
  assert.ok(uploads.resolve(activePlanFile.id));
  now += 2 * DAY;
  assert.equal(uploads.cleanup().deleted, 1);
  assert.equal(uploads.resolve(activePlanFile.id), undefined);
  assert.ok(uploads.resolve(activeFile.id), "still-running task attachment remains");
});

test("store: migrates legacy database without uploads table or tasks.attachments and preserves existing tasks", () => {
  const dbPath = join(tmp("atrium-legacy-"), "atrium.sqlite");
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE employees (
      id TEXT PRIMARY KEY, name TEXT, platform TEXT, gender TEXT, seed INTEGER,
      cwd TEXT, model TEXT, createdAt INTEGER, role TEXT NOT NULL DEFAULT 'worker'
    );
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, title TEXT, body TEXT, assigneeId TEXT, status TEXT,
      createdBy TEXT, cwd TEXT, summary TEXT, createdAt INTEGER, updatedAt INTEGER,
      planId TEXT, itemId TEXT
    );
    INSERT INTO tasks (id, title, body, assigneeId, status, createdBy, cwd, summary, createdAt, updatedAt)
    VALUES ('old-1', 'Old task', 'Body text', 'emp-1', 'done', 'user', '/tmp', 'Finished', 1000, 2000);
  `);
  legacy.close();

  // Opening with Store adds the uploads table and tasks.attachments column without breaking existing rows.
  const store = new Store(dbPath);
  const tasks = store.listTasks();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, "old-1");
  assert.equal(tasks[0].title, "Old task");
  assert.equal(tasks[0].attachments, undefined);

  // New uploads and tasks with attachments persist cleanly.
  store.saveUpload({
    id: "abcdef0123456789", name: "a.png", safeName: "a.png",
    mime: "image/png", size: 123, relPath: "abcdef0123456789/a.png", createdAt: 3000,
  });
  assert.equal(store.getUpload("abcdef0123456789")?.size, 123);

  const att = [{ id: "abcdef0123456789", name: "a.png", mime: "image/png", size: 123, path: "/tmp/a.png" }];
  store.saveTask({
    id: "new-1", title: "With file", body: "Look", assigneeId: "emp-1", status: "queued",
    createdBy: "user", cwd: "/tmp", attachments: att, createdAt: 3000, updatedAt: 3000,
  });
  store.close();

  const reopened = new Store(dbPath);
  assert.deepEqual(reopened.listTasks().find((t) => t.id === "new-1")?.attachments, att);
  assert.equal(reopened.listTasks().find((t) => t.id === "old-1")?.title, "Old task");
  reopened.close();
});

test("uploads: default limits and environment variable overrides", () => {
  assert.equal(DEFAULT_UPLOAD_LIMITS.maxFileBytes, 25 * 1024 * 1024);
  assert.equal(DEFAULT_UPLOAD_LIMITS.maxPerMessage, 10);
  assert.equal(DEFAULT_UPLOAD_LIMITS.maxTotalBytes, 2 * 1024 * 1024 * 1024);
  assert.equal(DEFAULT_UPLOAD_LIMITS.orphanTtlMs, 24 * 3600_000);
  assert.equal(DEFAULT_UPLOAD_LIMITS.retentionMs, 30 * 24 * 3600_000);

  const envLimits = uploadLimitsFromEnv({
    ATRIUM_UPLOAD_MAX_MB: "10",
    ATRIUM_UPLOAD_MAX_FILES: "5",
    ATRIUM_UPLOAD_QUOTA_MB: "512",
    ATRIUM_UPLOAD_RETENTION_DAYS: "0",
  });
  assert.equal(envLimits.maxFileBytes, 10 * 1024 * 1024);
  assert.equal(envLimits.maxPerMessage, 5);
  assert.equal(envLimits.maxTotalBytes, 512 * 1024 * 1024);
  assert.equal(envLimits.retentionMs, 0);
});

function ftypBox(major: string, compat: string[]): Buffer {
  const size = 16 + compat.length * 4;
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(size, 0);
  buf.write("ftyp", 4, "ascii");
  buf.write(major, 8, "ascii");
  buf.writeUInt32BE(0, 12);
  compat.forEach((b, i) => buf.write(b, 16 + i * 4, "ascii"));
  return buf;
}

const JPG_EXIF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]), Buffer.from("Exif\0\0fake-exif-jpeg")]);
const JPG_JFIF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from("JFIF\0\x01\x01fake-jfif-jpeg")]);
const GIF87 = Buffer.from("GIF87a\x01\x00\x01\x00");
const HEIF_COMPAT = Buffer.concat([ftypBox("isom", ["mif1", "miaf", "heic"]), Buffer.from("fake-heif-body")]);
const HEIF_MIF1 = Buffer.concat([ftypBox("mif1", ["miaf", "heic"]), Buffer.from("fake-mif1-body")]);
const AVIF_MAJOR = Buffer.concat([ftypBox("avif", ["mif1", "miaf"]), Buffer.from("fake-avif-body")]);
const AVIF_IN_COMPAT = Buffer.concat([ftypBox("mif1", ["avif", "miaf"]), Buffer.from("fake-avif-compat")]);

test("uploads: real header detection covers PNG, JPEG (JFIF/Exif), GIF87a/89a, WebP, HEIC/HEIF major+compat, and rejects AVIF/SVG/HTML/text", () => {
  assert.equal(detectRasterImage(PNG), "png");
  assert.equal(detectRasterImage(JPG_JFIF), "jpg");
  assert.equal(detectRasterImage(JPG_EXIF), "jpg");
  assert.equal(detectRasterImage(GIF87), "gif");
  assert.equal(detectRasterImage(GIF), "gif");
  assert.equal(detectRasterImage(WEBP), "webp");
  assert.equal(detectRasterImage(HEIC), "heic");
  assert.equal(detectRasterImage(HEIF_COMPAT), "heic");
  assert.equal(detectRasterImage(HEIF_MIF1), "heic");
  assert.equal(detectRasterImage(ftypBox("heix", ["mif1"])), "heic");
  assert.equal(detectRasterImage(ftypBox("msf1", [])), "heic");

  // AVIF must NOT be misclassified as HEIC even when compatible brands include mif1.
  assert.equal(detectRasterImage(AVIF_MAJOR), undefined);
  assert.equal(detectRasterImage(AVIF_IN_COMPAT), undefined);
  assert.equal(detectRasterImage(ftypBox("avis", ["msf1", "avif"])), undefined);

  // Non-image formats and MP4 video are rejected.
  assert.equal(detectRasterImage(ftypBox("mp42", ["isom", "mp42"])), undefined);
  assert.equal(detectRasterImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), undefined);
  assert.equal(detectRasterImage(Buffer.from("<!doctype html><html></html>")), undefined);
  assert.equal(detectRasterImage(Buffer.from("hello plain text")), undefined);
});

test("uploads: accepts uppercase, .heif, .jfif, extensionless, empty-filename, and mismatched image headers with content-based normalization", async () => {
  const { uploads } = makeUploads({ sipsBin: null });

  // Uppercase extensions
  const upperPng = await uploads.saveStream(chunksOf(PNG), "SCREENSHOT.PNG");
  assert.equal(upperPng.safeName, "SCREENSHOT.png");
  assert.equal(upperPng.mime, "image/png");

  // .jfif -> image/jpeg
  const jfif = await uploads.saveStream(chunksOf(JPG_JFIF), "camera.JFIF");
  assert.equal(jfif.safeName, "camera.jfif");
  assert.equal(jfif.mime, "image/jpeg");

  // .heif with compatible-brand HEIC header (without sips) -> image/heif
  const heifRaw = await uploads.saveStream(chunksOf(HEIF_COMPAT), "IMG_1001.HEIF");
  assert.equal(heifRaw.safeName, "IMG_1001.heif");
  assert.equal(heifRaw.mime, "image/heif");

  // Extensionless filename with PNG and Exif JPEG bytes -> inferred extension + MIME
  const noExtPng = await uploads.saveStream(chunksOf(PNG), "IMG_2026");
  assert.equal(noExtPng.safeName, "IMG_2026.png");
  assert.equal(noExtPng.name, "IMG_2026.png");
  assert.equal(noExtPng.mime, "image/png");
  assert.equal(statSync(uploads.resolve(noExtPng.id)!.path).mode & 0o777, 0o400);
  assert.equal(statSync(dirname(uploads.resolve(noExtPng.id)!.path)).mode & 0o777, 0o500);

  const noExtJpg = await uploads.saveStream(chunksOf(JPG_EXIF), "手機照片");
  assert.equal(noExtJpg.safeName, "手機照片.jpg");
  assert.equal(noExtJpg.name, "手機照片.jpg");
  assert.equal(noExtJpg.mime, "image/jpeg");

  // Empty / whitespace filename with PNG and JPEG bytes -> image.png / image.jpg
  const emptyPng = await uploads.saveStream(chunksOf(PNG), "");
  assert.equal(emptyPng.safeName, "image.png");
  assert.equal(emptyPng.name, "image.png");
  assert.equal(emptyPng.mime, "image/png");

  const blankJpg = await uploads.saveStream(chunksOf(JPG_JFIF), "   ");
  assert.equal(blankJpg.safeName, "image.jpg");
  assert.equal(blankJpg.name, "image.jpg");
  assert.equal(blankJpg.mime, "image/jpeg");

  // .HEIC filename whose actual bytes are JPEG -> normalized to .jpg + image/jpeg (converter not needed)
  let sipsCalled = false;
  const withMockSips = makeUploads({
    convertHeic: (_src, dst) => {
      sipsCalled = true;
      writeFileSync(dst, JPG);
      return true;
    },
  });
  const heicWithJpg = await withMockSips.uploads.saveStream(chunksOf(JPG_EXIF), "IMG_9001.HEIC");
  assert.equal(sipsCalled, false, "JPEG bytes named .HEIC should not invoke HEIC converter");
  assert.equal(heicWithJpg.safeName, "IMG_9001.jpg");
  assert.equal(heicWithJpg.name, "IMG_9001.jpg");
  assert.equal(heicWithJpg.mime, "image/jpeg");
  assert.ok(withMockSips.uploads.resolve(heicWithJpg.id)!.path.endsWith(".jpg"));

  // .PNG filename whose actual bytes are JPEG -> normalized to .jpg + image/jpeg
  const pngWithJpg = await uploads.saveStream(chunksOf(JPG_JFIF), "misnamed.PNG");
  assert.equal(pngWithJpg.safeName, "misnamed.jpg");
  assert.equal(pngWithJpg.name, "misnamed.jpg");
  assert.equal(pngWithJpg.mime, "image/jpeg");

  // .heif converts to .jpg via converter (and real /usr/bin/sips on macOS)
  const heifConverted = await withMockSips.uploads.saveStream(chunksOf(HEIF_COMPAT), "IMG_1002.HEIF");
  assert.equal(sipsCalled, true);
  assert.equal(heifConverted.safeName, "IMG_1002.jpg");
  assert.equal(heifConverted.name, "IMG_1002.jpg");
  assert.equal(heifConverted.mime, "image/jpeg");

  // Extensionless HEIC also converts to .jpg when converter is present
  const noExtHeic = await withMockSips.uploads.saveStream(chunksOf(HEIF_MIF1), "");
  assert.equal(noExtHeic.safeName, "image.jpg");
  assert.equal(noExtHeic.name, "image.jpg");
  assert.equal(noExtHeic.mime, "image/jpeg");

  if (process.platform === "darwin" && existsSync("/usr/bin/sips")) {
    const scratch = tmp("atrium-sips-heif-");
    const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    writeFileSync(join(scratch, "in.png"), png1x1);
    execFileSync("/usr/bin/sips", ["-s", "format", "heic", join(scratch, "in.png"), "--out", join(scratch, "in.heif")], { stdio: "ignore" });
    const realHeif = readFileSync(join(scratch, "in.heif"));
    const real = makeUploads({ sipsBin: "/usr/bin/sips" });
    const rec = await real.uploads.saveStream(chunksOf(realHeif), "mobile-shot.HEIF");
    assert.equal(rec.mime, "image/jpeg");
    assert.equal(rec.safeName, "mobile-shot.jpg");
    assert.equal(rec.name, "mobile-shot.jpg");
    assert.equal(matchesMagicBytes("jpg", readFileSync(real.uploads.resolve(rec.id)!.path)), true);
  }
});

test("uploads: rejects disguised text/HTML/SVG and .svg/.html/.exe/.avif with clear messages (no '(none)') and zero leftovers", async () => {
  const { dir, uploads } = makeUploads();

  // Explicit disallowed extensions (even if payload looks like PNG or AVIF)
  for (const [name, payload] of [
    ["icon.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["page.html", Buffer.from("<html><body>hi</body></html>")],
    ["tool.exe", Buffer.from("MZfake-exe")],
    ["pic.avif", AVIF_MAJOR],
    ["fake-png.svg", PNG],
    ["fake-png.avif", PNG],
  ] as const) {
    await assert.rejects(
      uploads.saveStream(chunksOf(payload), name),
      (err: any) => {
        assert.ok(err instanceof UploadError && err.status === 415, name);
        assert.equal(err.message.includes("(none)"), false, err.message);
        assert.ok(err.message.includes("is not allowed"), err.message);
        assert.ok(err.message.includes(SUPPORTED_TYPES_SUMMARY), err.message);
        return true;
      },
      name,
    );
  }

  // Plain text, HTML, SVG, AVIF disguised under image extensions (including all three disguised as .png)
  for (const [name, payload] of [
    ["disguised-text.png", Buffer.from("just plain text")],
    ["disguised-html.png", Buffer.from("<html><body>not a png</body></html>")],
    ["disguised-svg.png", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")],
    ["disguised.jpg", Buffer.from("<html><body>not a jpg</body></html>")],
    ["disguised.webp", Buffer.from("<svg><script>alert(1)</script></svg>")],
    ["disguised.heic", AVIF_MAJOR],
    ["disguised.heif", AVIF_IN_COMPAT],
  ] as const) {
    await assert.rejects(
      uploads.saveStream(chunksOf(payload), name),
      (err: any) => {
        assert.ok(err instanceof UploadError && err.status === 415, name);
        assert.equal(err.message.includes("(none)"), false, err.message);
        assert.match(err.message, /^file content does not match \./);
        return true;
      },
      name,
    );
  }

  // Extensionless and empty filenames with non-image payloads
  for (const [name, payload] of [
    ["Makefile", Buffer.from("all:\n\techo hi\n")],
    ["", Buffer.from("<html>not an image</html>")],
    ["   ", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["photo", AVIF_MAJOR],
  ] as const) {
    await assert.rejects(
      uploads.saveStream(chunksOf(payload), name),
      (err: any) => {
        assert.ok(err instanceof UploadError && err.status === 415, name || "<empty>");
        assert.equal(err.message.includes("(none)"), false, err.message);
        assert.ok(err.message.includes("has no extension"), err.message);
        assert.ok(err.message.includes(SUPPORTED_TYPES_SUMMARY), err.message);
        return true;
      },
      name || "<empty>",
    );
  }

  assert.deepEqual(listLeftovers(dir), []);
});
