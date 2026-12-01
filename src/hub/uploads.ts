// Uploaded files attached by the user on the office page: kept under DATA_DIR/uploads/<id>/<safeName>,
// outside every project repository and git worktree, so agents on any platform can read them by path
// without ever committing them into a project. Zero npm dependencies.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { Attachment, Plan, Task, UploadRecord } from "../core/types.ts";
import type { Store } from "./store.ts";

export const UPLOAD_ID_RE = /^[a-f0-9]{16}$/;
export const MAX_FILENAME_LEN = 80;

/** Allowed file extensions and their canonical MIME types (no HTML, SVG, scripts, executables or archives). */
export const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  yaml: "application/yaml",
  yml: "application/yaml",
  xml: "application/xml",
  log: "text/plain",
  diff: "text/x-diff",
  patch: "text/x-diff",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export const ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(MIME_BY_EXT));

/** Raster image MIME types that are safe to render inline in the browser (never SVG or HTML). */
export const INLINE_IMAGE_MIMES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const HEIC_BRANDS: ReadonlySet<string> = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis", "hevm", "hevs"]);
const ACTIVE_TASK_STATUSES: ReadonlySet<Task["status"]> = new Set(["queued", "running"]);
const ACTIVE_PLAN_STATUSES: ReadonlySet<Plan["status"]> = new Set(["proposed", "running", "gating", "blocked"]);
const TMP_STALE_MS = 3600_000;
const SIPS_DEFAULT = "/usr/bin/sips";

export interface UploadLimits {
  /** Maximum bytes per single uploaded file (default: 25 MiB). */
  maxFileBytes: number;
  /** Maximum attachments per message (default: 10). */
  maxPerMessage: number;
  /** Maximum total bytes across all stored uploads (default: 2 GiB). */
  maxTotalBytes: number;
  /** How long an unreferenced upload stays before cleanup (default: 24 hours). */
  orphanTtlMs: number;
  /** How long an attached upload stays after its task/plan finishes (default: 30 days; 0 = keep forever). */
  retentionMs: number;
  /** Minimum interval between automatic cleanup sweeps (default: 1 hour). */
  sweepIntervalMs: number;
}

export const DEFAULT_UPLOAD_LIMITS: Readonly<UploadLimits> = {
  maxFileBytes: 25 * 1024 * 1024,
  maxPerMessage: 10,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  orphanTtlMs: 24 * 3600_000,
  retentionMs: 30 * 24 * 3600_000,
  sweepIntervalMs: 3600_000,
};

/** Read optional upload limit overrides from ATRIUM_UPLOAD_* environment variables. */
export function uploadLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<UploadLimits> {
  const out: Partial<UploadLimits> = {};
  const pos = (v: string | undefined) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : undefined; };
  const maxMb = pos(env.ATRIUM_UPLOAD_MAX_MB);
  if (maxMb !== undefined) out.maxFileBytes = Math.round(maxMb * 1024 * 1024);
  const maxFiles = pos(env.ATRIUM_UPLOAD_MAX_FILES);
  if (maxFiles !== undefined) out.maxPerMessage = Math.floor(maxFiles);
  const quotaMb = pos(env.ATRIUM_UPLOAD_QUOTA_MB);
  if (quotaMb !== undefined) out.maxTotalBytes = Math.round(quotaMb * 1024 * 1024);
  if (env.ATRIUM_UPLOAD_RETENTION_DAYS !== undefined && env.ATRIUM_UPLOAD_RETENTION_DAYS.trim() !== "") {
    const days = Number(env.ATRIUM_UPLOAD_RETENTION_DAYS);
    if (Number.isFinite(days) && days >= 0) out.retentionMs = Math.round(days * 24 * 3600_000);
  }
  return out;
}

export class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isValidUploadId(id: string): boolean {
  return typeof id === "string" && UPLOAD_ID_RE.test(id);
}

/**
 * Turn an untrusted filename into a safe single path segment: basename only, Unicode NFC,
 * no control characters or `/ \ : \0`, no leading dots or `..`, keeping letters, digits and `-_.`,
 * at most 80 characters while keeping the extension. Falls back to "file".
 */
export function sanitizeFilename(raw: string): string {
  const cleaned = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
  // Handle both POSIX and Windows path separators before stripping anything else.
  const base = cleaned.split(/[/\\]+/).filter(Boolean).pop() ?? "";
  let s = base
    .normalize("NFC")
    .replace(/:/g, "_")
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._]+/, "")
    .replace(/[._]+$/, "");
  if (!s) return "file";

  const dot = s.lastIndexOf(".");
  let stem = dot > 0 ? s.slice(0, dot) : s;
  let ext = dot > 0 ? s.slice(dot).toLowerCase() : "";
  // Ignore absurdly long pseudo-extensions so the stem budget stays usable.
  if (ext.length > 16) { stem = s; ext = ""; }
  stem = stem.replace(/^[._]+/, "").replace(/[._]+$/, "");
  if (!stem) stem = "file";

  const budget = Math.max(1, MAX_FILENAME_LEN - ext.length);
  if (stem.length > budget) {
    let acc = "";
    for (const ch of stem) {
      if (acc.length + ch.length > budget) break;
      acc += ch;
    }
    stem = acc.replace(/[._]+$/, "") || "file".slice(0, budget);
  }
  return `${stem}${ext}`;
}

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/** Verify leading magic bytes for raster images and PDF; other whitelisted types pass. */
export function matchesMagicBytes(ext: string, head: Buffer): boolean {
  switch (ext) {
    case "png":
      return head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
        && head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a;
    case "jpg":
    case "jpeg":
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case "gif": {
      if (head.length < 6) return false;
      const sig = head.subarray(0, 6).toString("ascii");
      return sig === "GIF87a" || sig === "GIF89a";
    }
    case "webp":
      return head.length >= 12 && head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WEBP";
    case "heic":
      return head.length >= 12 && head.subarray(4, 8).toString("ascii") === "ftyp" && HEIC_BRANDS.has(head.subarray(8, 12).toString("ascii"));
    case "pdf":
      return head.length >= 5 && head.subarray(0, 5).toString("ascii") === "%PDF-";
    default:
      return true;
  }
}

function runSips(bin: string, src: string, dst: string): Promise<boolean> {
  return new Promise((resolveDone) => {
    execFile(bin, ["-s", "format", "jpeg", src, "--out", dst], { timeout: 30_000 }, (err) => resolveDone(!err));
  });
}

async function readHead(file: string, bytes = 32): Promise<Buffer> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export interface UploadsOptions {
  /** Absolute path to DATA_DIR/uploads. */
  dir: string;
  store: Store;
  limits?: Partial<UploadLimits>;
  now?: () => number;
  /** Path to macOS `sips` binary; null disables HEIC conversion. Defaults to `/usr/bin/sips` when present. */
  sipsBin?: string | null;
  /** Custom HEIC-to-JPEG converter (for tests). Overrides `sipsBin`. */
  convertHeic?: (srcPath: string, dstPath: string) => boolean | Promise<boolean>;
}

export interface CleanupOptions {
  now?: number;
  /** Bypass the hourly throttle (used when reclaiming space for quota or in tests). */
  force?: boolean;
  /** Optional in-memory tasks/plans snapshot; defaults to reading from Store. */
  tasks?: Task[];
  plans?: Plan[];
}

export interface CleanupResult {
  deleted: number;
  freedBytes: number;
  skipped: boolean;
}

export class Uploads {
  readonly dir: string;
  readonly limits: Readonly<UploadLimits>;
  #rootPrefix: string;
  #tmpDir: string;
  #store: Store;
  #now: () => number;
  #convertHeic?: (srcPath: string, dstPath: string) => boolean | Promise<boolean>;
  #lastCleanupAt?: number;

  constructor(opts: UploadsOptions) {
    this.dir = resolve(opts.dir);
    this.#rootPrefix = this.dir + sep;
    this.#tmpDir = join(this.dir, ".tmp");
    this.#store = opts.store;
    this.limits = { ...DEFAULT_UPLOAD_LIMITS, ...opts.limits };
    this.#now = opts.now ?? Date.now;
    if (opts.convertHeic) {
      this.#convertHeic = opts.convertHeic;
    } else if (opts.sipsBin !== null) {
      const bin = opts.sipsBin ?? SIPS_DEFAULT;
      if (existsSync(bin)) this.#convertHeic = (src, dst) => runSips(bin, src, dst);
    }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
  }

  /** Verify `relPath` resolves strictly inside `this.dir` (defense against path traversal). */
  #safeAbsolute(relPath: string): string | undefined {
    const abs = resolve(this.dir, relPath);
    return abs.startsWith(this.#rootPrefix) ? abs : undefined;
  }

  /**
   * Stream an incoming file to disk with size, whitelist, magic-byte, HEIC conversion and quota checks.
   * On any rejection or mid-stream error, temporary files are deleted so nothing half-written remains.
   */
  async saveStream(
    stream: AsyncIterable<Uint8Array | Buffer | string>,
    rawFilename: string,
    opts?: { contentLength?: number },
  ): Promise<UploadRecord> {
    const safeName0 = sanitizeFilename(rawFilename);
    const ext0 = extensionOf(safeName0);
    if (!ALLOWED_EXTENSIONS.has(ext0)) {
      throw new UploadError(415, `file type "${ext0 || "(none)"}" is not allowed`);
    }
    const displayName0 = String(rawFilename ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").split(/[/\\]+/).filter(Boolean).pop()?.trim().slice(0, 200) || safeName0;

    const hinted = opts?.contentLength;
    if (hinted !== undefined && Number.isFinite(hinted)) {
      if (hinted <= 0) throw new UploadError(400, "file is empty");
      if (hinted > this.limits.maxFileBytes) {
        throw new UploadError(413, `file exceeds the ${formatLimit(this.limits.maxFileBytes)} limit`);
      }
      this.#ensureQuota(hinted);
    }

    mkdirSync(this.#tmpDir, { recursive: true, mode: 0o700 });
    const id = randomBytes(8).toString("hex");
    const tmpPath = join(this.#tmpDir, `${id}.part`);
    let convertedTmp: string | undefined;
    let finalDir: string | undefined;
    let finalAbs: string | undefined;
    let size = 0;
    const headParts: Buffer[] = [];
    let headLen = 0;

    try {
      const fh = await open(tmpPath, "wx", 0o600);
      try {
        for await (const raw of stream) {
          const chunk = typeof raw === "string" ? Buffer.from(raw) : Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
          if (!chunk.length) continue;
          size += chunk.length;
          if (size > this.limits.maxFileBytes) {
            throw new UploadError(413, `file exceeds the ${formatLimit(this.limits.maxFileBytes)} limit`);
          }
          if (headLen < 32) {
            const need = chunk.subarray(0, 32 - headLen);
            headParts.push(Buffer.from(need));
            headLen += need.length;
          }
          await fh.write(chunk);
        }
      } finally {
        await fh.close();
      }

      if (size === 0) throw new UploadError(400, "file is empty");
      const head = Buffer.concat(headParts, headLen);
      if (!matchesMagicBytes(ext0, head)) {
        throw new UploadError(415, `file content does not match .${ext0}`);
      }

      let safeName = safeName0;
      let displayName = displayName0;
      let mime = MIME_BY_EXT[ext0];
      let sourceTmp = tmpPath;
      let finalSize = size;

      // Convert HEIC to JPEG when macOS `sips` (or injected converter) is available.
      if (ext0 === "heic" && this.#convertHeic) {
        const jpgTmp = join(this.#tmpDir, `${id}.jpg`);
        convertedTmp = jpgTmp;
        const ok = await Promise.resolve(this.#convertHeic(tmpPath, jpgTmp)).catch(() => false);
        const st = ok ? statSync(jpgTmp, { throwIfNoEntry: false }) : undefined;
        if (st?.isFile() && st.size > 0 && st.size <= this.limits.maxFileBytes && matchesMagicBytes("jpg", await readHead(jpgTmp, 16))) {
          safeName = sanitizeFilename(safeName0.replace(/\.heic$/i, ".jpg"));
          displayName = displayName0.replace(/\.heic$/i, ".jpg");
          mime = MIME_BY_EXT.jpg;
          sourceTmp = jpgTmp;
          finalSize = st.size;
          rmSync(tmpPath, { force: true });
        } else {
          rmSync(jpgTmp, { force: true });
          convertedTmp = undefined;
        }
      }

      this.#ensureQuota(finalSize);

      const relPath = join(id, safeName);
      finalAbs = this.#safeAbsolute(relPath);
      if (!finalAbs || dirname(finalAbs) !== join(this.dir, id)) {
        throw new UploadError(400, "unsafe upload path");
      }

      finalDir = join(this.dir, id);
      mkdirSync(finalDir, { recursive: true, mode: 0o700 });
      chmodSync(finalDir, 0o700);
      renameSync(sourceTmp, finalAbs);
      // Lock the stored attachment and its per-upload directory read-only (0400/0500) so
      // file/edit tools on any platform cannot modify attachments or create files alongside them.
      chmodSync(finalAbs, 0o400);
      chmodSync(finalDir, 0o500);

      const record: UploadRecord = {
        id,
        name: displayName,
        safeName,
        mime,
        size: finalSize,
        relPath,
        createdAt: this.#now(),
      };
      this.#store.saveUpload(record);
      return record;
    } catch (err) {
      rmSync(tmpPath, { force: true });
      if (convertedTmp) rmSync(convertedTmp, { force: true });
      if (finalDir) {
        try { chmodSync(finalDir, 0o700); } catch {}
        if (finalAbs) try { chmodSync(finalAbs, 0o600); } catch {}
        rmSync(finalDir, { recursive: true, force: true });
      }
      throw err;
    }
  }

  /** Look up an upload by id and return its verified absolute path on disk, or undefined if invalid/missing. */
  resolve(id: string): { record: UploadRecord; path: string } | undefined {
    if (!isValidUploadId(id)) return undefined;
    const record = this.#store.getUpload(id);
    if (!record) return undefined;
    const abs = this.#safeAbsolute(record.relPath);
    if (!abs) return undefined;
    if (!statSync(abs, { throwIfNoEntry: false })?.isFile()) return undefined;
    return { record, path: abs };
  }

  /** Attach uploaded file ids to a task and return the Attachment list for Task.attachments. */
  claim(ids: string[], taskId: string): Attachment[] {
    const unique = [...new Set(ids)];
    if (unique.length > this.limits.maxPerMessage) {
      throw new UploadError(400, `at most ${this.limits.maxPerMessage} attachments per message`);
    }
    const found: { record: UploadRecord; path: string }[] = [];
    for (const id of unique) {
      if (!isValidUploadId(id)) throw new UploadError(400, `invalid attachment id: ${id}`);
      const hit = this.resolve(id);
      if (!hit) throw new UploadError(404, `attachment not found: ${id}`);
      if (hit.record.attachedTaskId && hit.record.attachedTaskId !== taskId) {
        throw new UploadError(409, `attachment ${id} is already attached to another task`);
      }
      found.push(hit);
    }
    for (const { record } of found) this.#store.attachUpload(record.id, taskId);
    return found.map(({ record, path }) => ({ id: record.id, name: record.name, mime: record.mime, size: record.size, path }));
  }

  /** Delete an upload that has not yet been attached to any task (user clicked remove before sending). */
  removeUnattached(id: string): boolean {
    if (!isValidUploadId(id)) return false;
    const record = this.#store.getUpload(id);
    if (!record) return false;
    if (record.attachedTaskId) throw new UploadError(409, "cannot delete an attachment already sent with a message");
    this.#removeRecord(record);
    return true;
  }

  /**
   * Remove expired uploads:
   * - Unreferenced uploads older than `orphanTtlMs` (default 24h)
   * - Attached uploads whose owning task, follower tasks and related plans have all ended
   *   and `retentionMs` (default 30d) have passed since the latest `updatedAt`.
   * Active tasks/plans are never deleted. Throttled to once per `sweepIntervalMs` unless `force: true`.
   */
  cleanup(opts?: CleanupOptions): CleanupResult {
    const now = opts?.now ?? this.#now();
    if (!opts?.force && this.#lastCleanupAt !== undefined && now - this.#lastCleanupAt < this.limits.sweepIntervalMs) {
      return { deleted: 0, freedBytes: 0, skipped: true };
    }
    this.#lastCleanupAt = now;

    const tasks = opts?.tasks ?? this.#store.listTasks();
    const plans = opts?.plans ?? this.#store.listPlans();
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const followers = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.forTask) continue;
      const list = followers.get(t.forTask);
      if (list) list.push(t); else followers.set(t.forTask, [t]);
    }
    const planById = new Map(plans.map((p) => [p.id, p]));
    const plansByForTask = new Map<string, Plan[]>();
    for (const p of plans) {
      if (!p.forTask) continue;
      const list = plansByForTask.get(p.forTask);
      if (list) list.push(p); else plansByForTask.set(p.forTask, [p]);
    }

    let deleted = 0;
    let freedBytes = 0;
    for (const u of this.#store.listUploads()) {
      if (!u.attachedTaskId) {
        if (now - u.createdAt >= this.limits.orphanTtlMs) {
          this.#removeRecord(u);
          deleted++;
          freedBytes += u.size;
        }
        continue;
      }
      if (this.limits.retentionMs <= 0) continue;

      const root = taskById.get(u.attachedTaskId);
      const relatedTasks: Task[] = [...(root ? [root] : []), ...(followers.get(u.attachedTaskId) ?? [])];
      const relatedPlans = new Set<Plan>(plansByForTask.get(u.attachedTaskId) ?? []);
      for (const t of relatedTasks) {
        if (t.planId) {
          const p = planById.get(t.planId);
          if (p) relatedPlans.add(p);
        }
      }

      if (relatedTasks.some((t) => ACTIVE_TASK_STATUSES.has(t.status))) continue;
      if ([...relatedPlans].some((p) => ACTIVE_PLAN_STATUSES.has(p.status))) continue;

      const endedAt = Math.max(
        relatedTasks.length || relatedPlans.size ? 0 : u.createdAt,
        ...relatedTasks.map((t) => t.updatedAt),
        ...[...relatedPlans].map((p) => p.updatedAt),
      );
      if (now - endedAt >= this.limits.retentionMs) {
        this.#removeRecord(u);
        deleted++;
        freedBytes += u.size;
      }
    }

    // Also remove any orphaned .tmp/*.part files left behind by an abrupt crash.
    this.#cleanStaleTmp(now);
    return { deleted, freedBytes, skipped: false };
  }

  /**
   * Ensure adding `neededBytes` stays within `maxTotalBytes`.
   * If full: first cleans expired files, then evicts oldest unreferenced files if that suffices;
   * otherwise refuses with 507 without deleting pending files in vain.
   */
  #ensureQuota(neededBytes: number): void {
    if (this.#store.totalUploadBytes() + neededBytes <= this.limits.maxTotalBytes) return;
    this.cleanup({ force: true });
    let total = this.#store.totalUploadBytes();
    if (total + neededBytes <= this.limits.maxTotalBytes) return;

    const unreferenced = this.#store.listUploads().filter((u) => !u.attachedTaskId);
    const reclaimable = unreferenced.reduce((sum, u) => sum + u.size, 0);
    if (total - reclaimable + neededBytes > this.limits.maxTotalBytes) {
      throw new UploadError(507, `uploads storage limit (${formatLimit(this.limits.maxTotalBytes)}) is full`);
    }
    for (const u of unreferenced) {
      this.#removeRecord(u);
      total -= u.size;
      if (total + neededBytes <= this.limits.maxTotalBytes) return;
    }
  }

  #removeRecord(u: UploadRecord): void {
    const abs = this.#safeAbsolute(u.relPath);
    if (abs) {
      const parent = dirname(abs);
      if (parent.startsWith(this.#rootPrefix) && parent !== this.dir) {
        try { chmodSync(parent, 0o700); } catch {}
      }
      try { chmodSync(abs, 0o600); } catch {}
      rmSync(abs, { force: true });
      if (parent.startsWith(this.#rootPrefix) && parent !== this.dir) {
        rmSync(parent, { recursive: true, force: true });
      }
    }
    this.#store.deleteUpload(u.id);
  }

  #cleanStaleTmp(now: number): void {
    if (!existsSync(this.#tmpDir)) return;
    try {
      for (const name of readdirSync(this.#tmpDir)) {
        const file = join(this.#tmpDir, name);
        const st = statSync(file, { throwIfNoEntry: false });
        if (st && now - st.mtimeMs >= TMP_STALE_MS) rmSync(file, { recursive: true, force: true });
      }
    } catch {}
  }
}

function formatLimit(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(bytes % (1024 * 1024 * 1024) ? 1 : 0)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) ? 1 : 0)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
