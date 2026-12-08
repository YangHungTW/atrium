// What holds the user's secrets is the user's alone to read: the hub's folder (0700), its
// database and the hub's MCP file (0600), and the files a connector keeps its sign-in in, which
// some connectors write again as 0644. What is made readable by others is made private again,
// and a line says so; never what the file holds.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

/** Make a file 0600 when it is readable or writable by anyone else; says so on `log`. A link or a folder is left as it is. Whether it was changed. */
export function makePrivate(file: string, log?: (line: string) => void): boolean {
  let mode: number;
  try {
    const st = lstatSync(file);
    if (!st.isFile()) return false;
    mode = st.mode & 0o777;
  } catch { return false; }
  if (mode === 0o600) return false;
  chmodSync(file, 0o600);
  log?.(`${file} could be read by others (${mode.toString(8).padStart(4, "0")}): made 0600`);
  return true;
}

/** The files of the hub's folder that hold secrets: its database (and SQLite's -wal and -shm), the MCP file and its copies, the login. */
const PRIVATE = /^(atrium\.sqlite(-wal|-shm|-journal)?|mcp\.json(\.bak-.*)?|login\.json)$/;

/**
 * The hub's folder made the user's alone (0700, made so if it is new), and the files in it that
 * hold secrets 0600. Run when the hub starts, before anything is opened in it.
 */
export function privateDataDir(dir: string, log?: (line: string) => void): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mode = lstatSync(dir).mode & 0o777;
  if (mode !== 0o700) {
    chmodSync(dir, 0o700);
    log?.(`${dir} could be read by others (${mode.toString(8).padStart(4, "0")}): made 0700`);
  }
  for (const name of readdirSync(dir)) if (PRIVATE.test(name)) makePrivate(join(dir, name), log);
}

/** A new SQLite database's file and its companions: what SQLite makes takes the mode of the database itself. */
export function privateDatabase(path: string, log?: (line: string) => void): void {
  for (const f of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) if (existsSync(f)) makePrivate(f, log);
}

/** A connector's sign-in files (Gmail's token.json and credentials.json) made private again before it starts. */
export function privateSignIn(dir: string, names: string[], log?: (line: string) => void): void {
  for (const name of names) makePrivate(join(dir, basename(name)), log);
}
