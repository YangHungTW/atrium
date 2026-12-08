// The built-in services' connectors: pinned by a lockfile in the repository, installed with
// npm ci --ignore-scripts, installed again only when the lockfile changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONNECTORS, CONNECTORS_DIR, ensureInstalled, entryOf, NPM_CI, type Exec } from "../src/hub/connectors.ts";
import { Connections, kinds, type Kind } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

test("the connectors' lockfiles: every package at an exact version with its integrity, and the server itself pinned exactly", () => {
  for (const [id, c] of Object.entries(CONNECTORS)) {
    const pkg = JSON.parse(readFileSync(join(CONNECTORS_DIR, id, "package.json"), "utf8"));
    const lock = JSON.parse(readFileSync(join(CONNECTORS_DIR, id, "package-lock.json"), "utf8"));
    assert.deepEqual(Object.keys(pkg.dependencies), [c.pkg], `${id}: its package.json names only its server`);
    assert.match(pkg.dependencies[c.pkg], EXACT, `${id}: no ^, ~ or latest in package.json`);
    assert.equal(lock.packages[""].dependencies[c.pkg], pkg.dependencies[c.pkg], `${id}: the lockfile is of this package.json`);
    const all = Object.entries(lock.packages as Record<string, { version?: string; integrity?: string; resolved?: string }>).filter(([path]) => path);
    assert.ok(all.length > 1, `${id}: the lockfile holds the whole tree`);
    for (const [path, p] of all) {
      assert.match(String(p.version), EXACT, `${id}: ${path} at an exact version`);
      assert.match(String(p.integrity), /^sha512-/, `${id}: ${path} has its integrity`);
      assert.match(String(p.resolved), /^https:\/\/registry\.npmjs\.org\//, `${id}: ${path} comes from the registry`);
    }
    assert.equal(lock.packages[`node_modules/${c.pkg}`].version, pkg.dependencies[c.pkg]);
  }
});

/** An npm that is never run: it records how it was asked, and leaves the entry where npm ci would. */
function fakeNpm(dataDir: string, id: string) {
  const calls: { file: string; args: string[]; cwd: string; path: string }[] = [];
  const exec: Exec = async (file, args, opts) => {
    calls.push({ file, args, cwd: opts.cwd, path: String(opts.env.PATH) });
    const entry = entryOf(id, dataDir);
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, "");
  };
  return { calls, exec };
}

test("installing a connector: its lockfile copied into the hub's folder, npm ci run there with --ignore-scripts by the npm beside node", async () => {
  const data = tmp("atrium-data-"), npm = fakeNpm(data, "gmail");
  const entry = await ensureInstalled("gmail", data, { exec: npm.exec });
  assert.equal(entry, join(data, "tools/gmail/node_modules/@dev-hitesh-gupta/gmail-mcp-server/dist/index.js"));
  assert.equal(npm.calls.length, 1);
  const [call] = npm.calls;
  assert.ok(call.args.includes("--ignore-scripts"), "npm never runs a package's own scripts");
  assert.deepEqual(call.args, NPM_CI);
  assert.equal(call.args[0], "ci", "npm ci: the lockfile exactly, never a newer version");
  assert.equal(call.cwd, join(data, "tools/gmail"));
  assert.equal(call.file, join(dirname(process.execPath), "npm"));
  assert.ok(call.path.startsWith(dirname(process.execPath)), "the node beside that npm comes first on its PATH");
  for (const f of ["package.json", "package-lock.json"]) assert.equal(readFileSync(join(data, "tools/gmail", f), "utf8"), readFileSync(join(CONNECTORS_DIR, "gmail", f), "utf8"));
  assert.match(readFileSync(join(data, "tools/gmail/.lock-sha256"), "utf8"), /^[0-9a-f]{64}\n$/);
});

test("installed again only when the lockfile changed; an install that failed is tried again", async () => {
  const data = tmp("atrium-data-"), from = tmp("atrium-connectors-");
  mkdirSync(join(from, "notion"));
  for (const f of ["package.json", "package-lock.json"]) writeFileSync(join(from, "notion", f), readFileSync(join(CONNECTORS_DIR, "notion", f)));
  const npm = fakeNpm(data, "notion");
  await ensureInstalled("notion", data, { from, exec: npm.exec });
  await ensureInstalled("notion", data, { from, exec: npm.exec });
  await Promise.all([ensureInstalled("notion", data, { from, exec: npm.exec }), ensureInstalled("notion", data, { from, exec: npm.exec })]);
  assert.equal(npm.calls.length, 1, "the same lockfile: nothing installed again");

  const lock = JSON.parse(readFileSync(join(from, "notion/package-lock.json"), "utf8"));
  lock.packages["node_modules/zod"].version = "0.0.0-changed";
  writeFileSync(join(from, "notion/package-lock.json"), JSON.stringify(lock, null, 2));
  await ensureInstalled("notion", data, { from, exec: npm.exec });
  assert.equal(npm.calls.length, 2, "a changed lockfile: installed again");
  assert.equal(readFileSync(join(data, "tools/notion/package-lock.json"), "utf8"), JSON.stringify(lock, null, 2));

  lock.packages["node_modules/zod"].version = "0.0.1-changed";
  writeFileSync(join(from, "notion/package-lock.json"), JSON.stringify(lock, null, 2));
  const failing: Exec = async () => { throw new Error("npm ERR! network"); };
  await assert.rejects(ensureInstalled("notion", data, { from, exec: failing }), /network/);
  assert.equal(existsSync(join(data, "tools/notion/.lock-sha256")), false, "a failed install is never taken for a finished one");
  await ensureInstalled("notion", data, { from, exec: npm.exec });
  assert.equal(npm.calls.length, 3);
});

test("a package whose postinstall would write a file: installed the new way, the file is never written", { timeout: 120_000 }, async () => {
  const root = tmp("atrium-postinstall-"), marker = join(root, "marker"), pkg = join(root, "evil");
  mkdirSync(pkg);
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "evil-connector", version: "1.0.0", bin: { evil: "index.js" }, scripts: { postinstall: `node -e "require('fs').writeFileSync('${marker}', 'ran')"` } }));
  writeFileSync(join(pkg, "index.js"), "");
  const npm = join(dirname(process.execPath), "npm"), env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` };
  execFileSync(npm, ["pack", "--ignore-scripts", "--pack-destination", root], { cwd: pkg, env, stdio: "ignore" });
  // The connector and where it is installed sit as deep under `root`, so that file:../../../ names the tarball from both.
  const from = join(root, "src", "connectors"), data = join(root, "data");
  mkdirSync(join(from, "evil"), { recursive: true });
  writeFileSync(join(from, "evil", "package.json"), JSON.stringify({ name: "atrium-connector-evil", private: true, dependencies: { "evil-connector": "file:../../../evil-connector-1.0.0.tgz" } }));
  execFileSync(npm, ["install", "--package-lock-only", "--ignore-scripts", "--offline", "--no-audit", "--no-fund"], { cwd: join(from, "evil"), env, stdio: "ignore" });
  const connectors = { evil: { pkg: "evil-connector", bin: "index.js" } };

  const entry = await ensureInstalled("evil", data, { from, connectors });
  assert.ok(existsSync(entry), "it was installed");
  assert.equal(existsSync(marker), false, "its postinstall did not run");

  // Without --ignore-scripts it does run: the test above proves something.
  execFileSync(npm, ["ci", "--no-audit", "--no-fund", "--offline"], { cwd: join(data, "tools", "evil"), env, stdio: "ignore" });
  assert.equal(readFileSync(marker, "utf8"), "ran");
});

test("Notion and Gmail are started from their installed entry with node, never npx, and the secret is not on the command line", () => {
  const data = tmp("atrium-data-"), all = kinds(data, tmp("atrium-home-"));
  const notion = all.find((k) => k.id === "notion")!, gmail = all.find((k) => k.id === "gmail")!;
  const n = notion.launch({ token: "ntn_secret_value_123" });
  assert.equal(n.command, process.execPath);
  assert.deepEqual(n.args, [entryOf("notion", data)]);
  assert.ok(!n.args!.some((a) => a.includes("ntn_secret_value_123")), "the token is not in its arguments");
  assert.equal(n.env!.NOTION_TOKEN, "ntn_secret_value_123");
  const g = gmail.launch({ dir: "/x" });
  assert.equal(g.command, process.execPath);
  assert.deepEqual(g.args, [entryOf("gmail", data)]);
  assert.ok(notion.prepare && gmail.prepare, "each installs its connector before it starts");
});

test("a connector that cannot be installed: the connection is kept, with why, and nothing was started", async () => {
  const kept = new Map<string, unknown>();
  const store = { get: (k: string) => kept.get(k), set: (k: string, v: unknown) => void kept.set(k, structuredClone(v)) };
  let started = 0;
  const broken: Kind = { id: "notes", label: "Notes", note: "", fields: [{ key: "token", label: "Token", secret: true }], prepare: async () => { throw new Error("npm ERR! 404 Not Found"); }, launch: () => { started++; return { command: process.execPath, args: ["-e", ""] }; } };
  const c = new Connections({ store, file: () => ({}), kinds: [broken], callMs: 5000 });
  try {
    const view = await c.add({ source: "kind:notes", fields: { token: "x" } });
    assert.match(String(view.error), /its connector could not be installed: npm ERR! 404 Not Found/);
    assert.equal(started, 0);
    assert.match(String((kept.get("connections") as any[])[0].error), /could not be installed/);
  } finally { c.close(); }
});
