// SQLite persistence for employees and tasks (node:sqlite, no dependencies).
import { closeSync, existsSync, openSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { privateDatabase } from "./perms.ts";
import type { Employee, Plan, Question, Said, Spend, Task, UploadRecord } from "../core/types.ts";

/** SQLite returns NULL for absent optional columns; keep them absent instead. */
const strip = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;

export class Store {
  #db: DatabaseSync;

  constructor(path: string) {
    // It holds what signs connections in: the user's alone from the start (SQLite's -wal and
    // -shm take its mode), and made so again when an older one is not.
    const file = path !== ":memory:" && !path.startsWith("file:");
    if (file && !existsSync(path)) closeSync(openSync(path, "wx", 0o600));
    // Loaded here, not imported: Node's warning that SQLite is experimental then comes after the hub's log is set up (log.ts), which leaves it out.
    this.#db = new (process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite")).DatabaseSync(path);
    if (file) privateDatabase(path, (line) => console.log(line));
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY, name TEXT, platform TEXT, gender TEXT, seed INTEGER,
        cwd TEXT, model TEXT, createdAt INTEGER, role TEXT NOT NULL DEFAULT 'worker'
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, title TEXT, body TEXT, assigneeId TEXT, status TEXT,
        createdBy TEXT, cwd TEXT, summary TEXT, createdAt INTEGER, updatedAt INTEGER,
        planId TEXT, itemId TEXT
      );
      CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, json TEXT, createdAt INTEGER);
      CREATE TABLE IF NOT EXISTS spend (employeeId TEXT PRIMARY KEY, json TEXT);
      CREATE TABLE IF NOT EXISTS said (id INTEGER PRIMARY KEY AUTOINCREMENT, employeeId TEXT, json TEXT);
      CREATE TABLE IF NOT EXISTS questions (id TEXT PRIMARY KEY, json TEXT);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, json TEXT);
      CREATE TABLE IF NOT EXISTS uploads (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, safeName TEXT NOT NULL,
        mime TEXT NOT NULL, size INTEGER NOT NULL, relPath TEXT NOT NULL,
        createdAt INTEGER NOT NULL, attachedTaskId TEXT
      );
    `);
    // Databases created before roles existed.
    const cols = this.#db.prepare("PRAGMA table_info(employees)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "role")) this.#db.exec("ALTER TABLE employees ADD COLUMN role TEXT NOT NULL DEFAULT 'worker'");
    if (!cols.some((c) => c.name === "officeId")) this.#db.exec("ALTER TABLE employees ADD COLUMN officeId TEXT");
    for (const c of ["session", "nextModel"]) if (!cols.some((x) => x.name === c)) this.#db.exec(`ALTER TABLE employees ADD COLUMN ${c} TEXT`);
    const tcols = this.#db.prepare("PRAGMA table_info(tasks)").all() as { name: string }[];
    if (!tcols.some((c) => c.name === "planId")) this.#db.exec("ALTER TABLE tasks ADD COLUMN planId TEXT; ALTER TABLE tasks ADD COLUMN itemId TEXT");
    // Who a task was given to outlives them: an answer is still read after its team has left.
    for (const [c, type] of [["assigneeName", "TEXT"], ["assigneeRole", "TEXT"], ["officeId", "TEXT"], ["quiet", "INTEGER"], ["forTask", "TEXT"], ["report", "TEXT"], ["attachments", "TEXT"], ["replyTo", "TEXT"]]) if (!tcols.some((x) => x.name === c)) this.#db.exec(`ALTER TABLE tasks ADD COLUMN ${c} ${type}`);
  }

  listEmployees(): Omit<Employee, "status">[] {
    // What is not set is absent, not null: a null `nextModel` would read as a model waiting.
    return this.#db.prepare("SELECT * FROM employees ORDER BY createdAt").all().map((r) => strip(r as object)) as any;
  }

  saveEmployee(e: Employee): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO employees (id, name, platform, role, gender, seed, cwd, model, createdAt, officeId, session, nextModel)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.id, e.name, e.platform, e.role, e.gender, e.seed, e.cwd, e.model ?? null, e.createdAt, e.officeId ?? null, e.session ?? null, e.nextModel ?? null);
  }

  deleteEmployee(id: string): void {
    this.#db.prepare("DELETE FROM employees WHERE id = ?").run(id);
  }

  listTasks(): Task[] {
    return (this.#db.prepare("SELECT * FROM tasks ORDER BY createdAt").all() as any[])
      .map(strip)
      .map((t: any) => ("quiet" in t ? { ...t, quiet: true } : t))
      .map((t: any) => (t.report ? { ...t, report: JSON.parse(t.report) } : t))
      .map((t: any) => (t.attachments ? { ...t, attachments: JSON.parse(t.attachments) } : t))
      .map((t: any) => (t.replyTo ? { ...t, replyTo: JSON.parse(t.replyTo) } : t)) as Task[];
  }

  saveTask(t: Task): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO tasks (id, title, body, assigneeId, status, createdBy, cwd, summary, createdAt, updatedAt, planId, itemId, assigneeName, assigneeRole, officeId, quiet, forTask, report, attachments, replyTo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(t.id, t.title, t.body, t.assigneeId, t.status, t.createdBy, t.cwd, t.summary ?? null, t.createdAt, t.updatedAt, t.planId ?? null, t.itemId ?? null, t.assigneeName ?? null, t.assigneeRole ?? null, t.officeId ?? null, t.quiet ? 1 : null, t.forTask ?? null, t.report ? JSON.stringify(t.report) : null, t.attachments?.length ? JSON.stringify(t.attachments) : null, t.replyTo ? JSON.stringify(t.replyTo) : null);
  }

  listPlans(): Plan[] {
    return (this.#db.prepare("SELECT json FROM plans ORDER BY createdAt").all() as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  savePlan(p: Plan): void {
    this.#db.prepare("INSERT OR REPLACE INTO plans (id, json, createdAt) VALUES (?, ?, ?)").run(p.id, JSON.stringify(p), p.createdAt);
  }

  /** One row per employee ever hired who used anything; rows are kept when the employee is fired. */
  listSpend(): Spend[] {
    return (this.#db.prepare("SELECT json FROM spend").all() as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  saveSpend(s: Spend): void {
    this.#db.prepare("INSERT OR REPLACE INTO spend (employeeId, json) VALUES (?, ?)").run(s.employeeId, JSON.stringify(s));
  }

  /** What was said in the office, oldest first. */
  listSaid(): Said[] {
    return (this.#db.prepare("SELECT json FROM said ORDER BY id").all() as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  /** Keeps the newest `keep` rows of the whole office and drops the rest. */
  saveSaid(s: Said, keep: number): void {
    const { lastInsertRowid } = this.#db.prepare("INSERT INTO said (employeeId, json) VALUES (?, ?)").run(s.employeeId, JSON.stringify(s));
    this.#db.prepare("DELETE FROM said WHERE id <= ?").run(Number(lastInsertRowid) - keep);
  }

  /** Drop what someone said, but for what `keep` gives back: that is kept in its place, as given. */
  forgetSaid(employeeId: string, keep: (s: Said) => Said | undefined = () => undefined): void {
    for (const { id, json } of this.#db.prepare("SELECT id, json FROM said WHERE employeeId = ?").all(employeeId) as { id: number; json: string }[]) {
      const kept = keep(JSON.parse(json));
      if (kept) this.#db.prepare("UPDATE said SET json = ? WHERE id = ?").run(JSON.stringify(kept), id);
      else this.#db.prepare("DELETE FROM said WHERE id = ?").run(id);
    }
  }

  /** Questions nobody has answered yet: an asker still waits for them after a restart. */
  listQuestions(): Question[] {
    return (this.#db.prepare("SELECT json FROM questions").all() as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  saveQuestion(q: Question): void {
    this.#db.prepare("INSERT OR REPLACE INTO questions (id, json) VALUES (?, ?)").run(q.id, JSON.stringify(q));
  }

  deleteQuestion(id: string): void {
    this.#db.prepare("DELETE FROM questions WHERE id = ?").run(id);
  }

  /** Uploaded files, oldest first. */
  listUploads(): UploadRecord[] {
    return (this.#db.prepare("SELECT * FROM uploads ORDER BY createdAt").all() as any[]).map(strip) as UploadRecord[];
  }

  getUpload(id: string): UploadRecord | undefined {
    const row = this.#db.prepare("SELECT * FROM uploads WHERE id = ?").get(id) as any;
    return row ? strip(row) : undefined;
  }

  saveUpload(u: UploadRecord): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO uploads (id, name, safeName, mime, size, relPath, createdAt, attachedTaskId)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(u.id, u.name, u.safeName, u.mime, u.size, u.relPath, u.createdAt, u.attachedTaskId ?? null);
  }

  attachUpload(id: string, taskId: string): void {
    this.#db.prepare("UPDATE uploads SET attachedTaskId = ? WHERE id = ?").run(taskId, id);
  }

  deleteUpload(id: string): void {
    this.#db.prepare("DELETE FROM uploads WHERE id = ?").run(id);
  }

  totalUploadBytes(): number {
    const row = this.#db.prepare("SELECT COALESCE(SUM(size), 0) AS total FROM uploads").get() as { total: number };
    return Number(row?.total ?? 0);
  }

  /** Single values kept by name: the settings, what the user put aside. */
  get<T>(key: string): T | undefined {
    const row = this.#db.prepare("SELECT json FROM kv WHERE key = ?").get(key) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : undefined;
  }

  set(key: string, value: unknown): void {
    this.#db.prepare("INSERT OR REPLACE INTO kv (key, json) VALUES (?, ?)").run(key, JSON.stringify(value));
  }

  close(): void {
    this.#db.close();
  }
}
