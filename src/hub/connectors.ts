// The connectors the hub starts for a built-in service (Notion, Gmail): each at an exact version
// with every package under it pinned by a lockfile kept in this repository (connectors/<id>/),
// installed into the hub's own folder with `npm ci --ignore-scripts`. So what runs with the
// user's sign-in is what was reviewed, never whatever the registry has today (as `npx` gave),
// and installing it runs none of its packages' own scripts. scripts/bump-connector.sh changes one.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** One connector: the package that is the MCP server, and the file of it that is started. */
export interface Connector {
  pkg: string;
  /** Its entry, relative to the package's folder (the `bin` of its package.json). */
  bin: string;
}

export const CONNECTORS: Record<string, Connector> = {
  notion: { pkg: "@notionhq/notion-mcp-server", bin: "bin/cli.mjs" },
  gmail: { pkg: "@dev-hitesh-gupta/gmail-mcp-server", bin: "dist/index.js" },
  playwright: { pkg: "@playwright/mcp", bin: "cli.js" },
};

/** Where each connector's package.json and package-lock.json are kept: in this repository. */
export const CONNECTORS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "connectors");

/** Runs a program to its end; rejects with what it said when it fails. */
export type Exec = (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<void>;

/** What `npm ci` is run with: the lockfile exactly, nothing of any package's own scripts. */
export const NPM_CI = ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier"];

const run: Exec = (file, args, opts) => new Promise((done, fail) => {
  execFile(file, args, { ...opts, timeout: 5 * 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, _out, errOut) => {
    if (!err) return done();
    const said = String(errOut ?? "").trim().split("\n").filter((l) => /ERR|error/i.test(l)).slice(-4).join(" ");
    fail(new Error(`${said || err.message}`.slice(0, 400)));
  });
});

/** Where a connector is installed, and the file of it that is started (there or not yet). */
export function entryOf(id: string, dataDir: string, connectors = CONNECTORS): string {
  const c = connectors[id];
  if (!c) throw new Error(`there is no connector "${id}"`);
  return join(dataDir, "tools", id, "node_modules", ...c.pkg.split("/"), c.bin);
}

/** What the lockfile and package.json of a connector hash to: what is installed is told by it. */
export function lockHash(from: string): string {
  return createHash("sha256").update(readFileSync(join(from, "package.json"))).update("\0").update(readFileSync(join(from, "package-lock.json"))).digest("hex");
}

const installing = new Map<string, Promise<string>>();

/**
 * Install a connector into `<dataDir>/tools/<id>/` from its lockfile, unless what is there was
 * installed from the same lockfile (`.lock-sha256`). Resolves with the file to start. One
 * install of a folder at a time: whoever asks meanwhile waits for the same one.
 */
export function ensureInstalled(id: string, dataDir: string, opts: { from?: string; exec?: Exec; npm?: string; connectors?: Record<string, Connector> } = {}): Promise<string> {
  const dir = join(dataDir, "tools", id);
  const under = installing.get(dir);
  if (under) return under;
  const p = install(id, dir, dataDir, opts).finally(() => installing.delete(dir));
  installing.set(dir, p);
  return p;
}

async function install(id: string, dir: string, dataDir: string, opts: { from?: string; exec?: Exec; npm?: string; connectors?: Record<string, Connector> }): Promise<string> {
  const connectors = opts.connectors ?? CONNECTORS;
  const entry = entryOf(id, dataDir, connectors);
  const from = join(opts.from ?? CONNECTORS_DIR, id);
  if (!existsSync(join(from, "package-lock.json"))) throw new Error(`connector "${id}" has no lockfile (${join(from, "package-lock.json")})`);
  const hash = lockHash(from), mark = join(dir, ".lock-sha256");
  if (existsSync(entry) && existsSync(mark) && readFileSync(mark, "utf8").trim() === hash) return entry;
  mkdirSync(dir, { recursive: true });
  // Gone first: an install cut short is never taken for a finished one.
  rmSync(mark, { force: true });
  for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(from, f), join(dir, f));
  // The npm beside the node the hub runs on, found with that node first on its PATH (its #! asks for node).
  const bin = dirname(process.execPath);
  const npm = opts.npm ?? join(bin, "npm");
  await (opts.exec ?? run)(npm, NPM_CI, { cwd: dir, env: { ...process.env, PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter) } });
  if (!existsSync(entry)) throw new Error(`connector "${id}" was installed, but ${connectors[id].pkg} has no ${connectors[id].bin}`);
  writeFileSync(mark, `${hash}\n`);
  return entry;
}
