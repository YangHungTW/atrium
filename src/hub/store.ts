// SQLite persistence for employees and tasks (node:sqlite, no dependencies).
import { DatabaseSync } from "node:sqlite";
import type { Employee, Task } from "../core/types.ts";

export class Store {
  #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY, name TEXT, platform TEXT, gender TEXT, seed INTEGER,
        cwd TEXT, model TEXT, createdAt INTEGER, role TEXT NOT NULL DEFAULT 'worker'
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, title TEXT, body TEXT, assigneeId TEXT, status TEXT,
        createdBy TEXT, cwd TEXT, summary TEXT, createdAt INTEGER, updatedAt INTEGER
      );
    `);
    // Databases created before roles existed.
    const cols = this.#db.prepare("PRAGMA table_info(employees)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "role")) this.#db.exec("ALTER TABLE employees ADD COLUMN role TEXT NOT NULL DEFAULT 'worker'");
  }

  listEmployees(): Omit<Employee, "status">[] {
    return this.#db.prepare("SELECT * FROM employees ORDER BY createdAt").all() as any;
  }

  saveEmployee(e: Employee): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO employees (id, name, platform, role, gender, seed, cwd, model, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(e.id, e.name, e.platform, e.role, e.gender, e.seed, e.cwd, e.model ?? null, e.createdAt);
  }

  deleteEmployee(id: string): void {
    this.#db.prepare("DELETE FROM employees WHERE id = ?").run(id);
  }

  listTasks(): Task[] {
    return this.#db.prepare("SELECT * FROM tasks ORDER BY createdAt").all() as any;
  }

  saveTask(t: Task): void {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO tasks (id, title, body, assigneeId, status, createdBy, cwd, summary, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(t.id, t.title, t.body, t.assigneeId, t.status, t.createdBy, t.cwd, t.summary ?? null, t.createdAt, t.updatedAt);
  }

  close(): void {
    this.#db.close();
  }
}
