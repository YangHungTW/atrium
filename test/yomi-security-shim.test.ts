// Yomi's keychain writes go through bin/yomi-shims/security. (2026-12-07: after a LINE sign-in
// the Mac asked for its password six times in a row, "為什麼登入後 mac 會連續跳 access key 的
// allow confirm?": Yomi updates its item with `security add-generic-password … -U -A`, and -A sets
// the item's access list again each time.) The shim passes everything on but that lone -A, and the
// hub starts Yomi, both `serve` and `login`, with the shim's folder first on its PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { YOMI_SHIMS, YOMI_SIGN_IN, kinds, lineSignIn, yomiPath } from "../src/hub/connect.ts";
import { tmp } from "./repo.ts";

const SHIM = join(YOMI_SHIMS, "security");

/** Runs the shim with a stand-in for /usr/bin/security that writes down what it was given, one argument a line. */
function run(args: string[], exit = 0) {
  const dir = tmp("atrium-shim-"), seen = join(dir, "args.txt"), target = join(dir, "security");
  writeFileSync(target, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${JSON.stringify(seen)}\necho "from security"\nexit ${exit}\n`, { mode: 0o755 });
  const r = spawnSync(SHIM, args, { encoding: "utf8", env: { ...process.env, ATRIUM_SECURITY_TARGET: target } });
  return { status: r.status, stdout: r.stdout, args: readFileSync(seen, "utf8").split("\n").slice(0, -1) };
}

test("the shim is a /bin/sh script anyone can run, and goes to /usr/bin/security unless a test says otherwise", () => {
  const text = readFileSync(SHIM, "utf8");
  assert.ok(text.startsWith("#!/bin/sh\n"));
  assert.ok(statSync(SHIM).mode & 0o111, "it can be run");
  assert.match(text, /target=\$\{ATRIUM_SECURITY_TARGET:-\/usr\/bin\/security\}/);
});

test("add-generic-password … -U -A: the -A is left out, everything else goes on in its order", () => {
  const r = run(["add-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "-w", "{\"token\":\"x\"}", "-U", "-A"]);
  assert.deepEqual(r.args, ["add-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "-w", "{\"token\":\"x\"}", "-U"]);
});

test("a value that is \"-A\" (the password, a service, an account …) is kept", () => {
  assert.deepEqual(run(["add-generic-password", "-s", "svc", "-a", "line", "-w", "-A", "-U", "-A"]).args, ["add-generic-password", "-s", "svc", "-a", "line", "-w", "-A", "-U"]);
  // -p is the older -w (Tomas's check, 2026-12-07: "-p -A" lost its -A and -s became the password).
  assert.deepEqual(run(["add-generic-password", "-p", "-A", "-s", "s", "-a", "a", "-U"]).args, ["add-generic-password", "-p", "-A", "-s", "s", "-a", "a", "-U"]);
  // Every option of `security add-generic-password -h` that takes a value keeps it; -U and -A take none.
  const valued = ["-a", "-c", "-C", "-D", "-G", "-j", "-l", "-s", "-p", "-w", "-X", "-T"];
  assert.deepEqual(run(["add-generic-password", ...valued.flatMap((o) => [o, "-A"]), "-U", "-A"]).args, ["add-generic-password", ...valued.flatMap((o) => [o, "-A"]), "-U"]);
  assert.deepEqual(run(["add-generic-password", "-U", "-A", "-s", "s", "-A", "-w", "p"]).args, ["add-generic-password", "-U", "-s", "s", "-w", "p"]);
  assert.deepEqual(run(["add-generic-password", "-s", "-A", "-a", "-A", "-l", "-A", "-w", "p"]).args, ["add-generic-password", "-s", "-A", "-a", "-A", "-l", "-A", "-w", "p"]);
  assert.deepEqual(run(["add-generic-password", "-A", "-s", "s", "-T", "/usr/bin/security", "-w", "p", "/tmp/a.keychain-db"]).args, ["add-generic-password", "-s", "s", "-T", "/usr/bin/security", "-w", "p", "/tmp/a.keychain-db"]);
});

test("any other command goes on as it came, -A and all", () => {
  for (const args of [["find-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "-w"], ["delete-generic-password", "-s", "svc", "-a", "line"], ["add-internet-password", "-s", "host", "-A"], ["help"]]) {
    assert.deepEqual(run(args).args, args);
  }
});

test("security's exit code and output come back as they were", () => {
  const ok = run(["find-generic-password", "-s", "svc"]);
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, "from security\n");
  assert.equal(run(["find-generic-password", "-s", "svc"], 44).status, 44);
  assert.equal(run(["add-generic-password", "-s", "svc", "-a", "line", "-w", "p", "-U", "-A"], 45).status, 45);
});

test("Yomi's serve is started with the shims first on its PATH, the hub's own PATH after it, and says so in the hub's log", () => {
  const launch = kinds(tmp("atrium-data-")).find((k) => k.id === "line")!.launch({});
  assert.equal(launch.env!.PATH, `${YOMI_SHIMS}:${process.env.PATH}`);
  assert.ok(existsSync(join(launch.env!.PATH.split(":")[0], "security")));
  assert.match(launch.log!, /yomi-shims/);
  assert.equal(yomiPath("/usr/bin:/bin"), `${YOMI_SHIMS}:/usr/bin:/bin`);
});

test("Yomi's login is started with the shims first on its PATH too, and the hub's log says so", async () => {
  const data = tmp("atrium-data-"), dir = join(data, "tools/yomi/node_modules/@rikaidev/yomi"), seen = join(data, "path.txt");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(seen)}, process.env.PATH);\nprocess.exit(1);\n`);
  const logged: string[] = [];
  await lineSignIn(join(dir, "run.mjs"), "", { say: () => {}, open: () => {}, log: (l) => logged.push(l) }).catch(() => {});
  assert.equal(readFileSync(seen, "utf8"), `${YOMI_SHIMS}:${process.env.PATH}`);
  assert.ok(logged.some((l) => /yomi-shims/.test(l)));
});

// ---- an item an older Yomi made with -A: deleted and added again, in a sign-in alone ----------

const LOGIN_KEYCHAIN = "/Users/someone/Library/Keychains/login.keychain-db";
interface Item { svce: string; acct: string; keychain?: string; decrypt: string[] | null }
/** What `security dump-keychain -a` lists of these items: their attributes and access lists, no secrets. `decrypt: null`: any program may decrypt it. */
function dumpOf(items: Item[]): string {
  return items.map((it) => [
    `keychain: "${it.keychain ?? LOGIN_KEYCHAIN}"`, "version: 512", `class: "genp"`, "attributes:",
    `    "acct"<blob>="${it.acct}"`, `    "cdat"<timedate>=0x32303236313031303037353830305A00  "20261010075800Z\\000"`, `    "svce"<blob>="${it.svce}"`,
    "access: 3 entries",
    "    entry 0:", "        authorizations (1): encrypt", "        don't-require-password", `        description: ${it.svce}`, "        applications: <null>",
    "    entry 1:", "        authorizations (6): decrypt derive export_clear export_wrapped mac sign", "        don't-require-password", `        description: ${it.svce}`,
    ...(it.decrypt === null ? ["        applications: <null>"] : [`        applications (${it.decrypt.length}):`, ...it.decrypt.map((a, i) => `            ${i}: ${a} (OK)`)]),
    "    entry 2:", "        authorizations (1): change_acl", `        description: ${it.svce}`, "        applications (0):",
  ].join("\n")).join("\n") + "\n";
}

/**
 * Runs the shim with a stand-in for /usr/bin/security (never the real one, so no keychain is
 * touched and nothing asks for the Mac's password): `dump-keychain` lists `items`, and every call is
 * written down, one argument a line. `signIn`: as during a sign-in the user started (ATRIUM_YOMI_SIGN_IN=1).
 */
function runWith(items: Item[], args: string[], signIn: boolean) {
  const dir = tmp("atrium-shim-acl-"), calls = join(dir, "calls"), dump = join(dir, "dump.txt"), target = join(dir, "security");
  mkdirSync(calls);
  writeFileSync(dump, dumpOf(items));
  writeFileSync(target, `#!/bin/sh\nn=$(ls ${JSON.stringify(calls)} | wc -l | tr -d ' ')\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${JSON.stringify(calls)}/$n\nif [ "$1" = dump-keychain ]; then cat ${JSON.stringify(dump)}; fi\nexit 0\n`, { mode: 0o755 });
  const env: NodeJS.ProcessEnv = { ...process.env, ATRIUM_SECURITY_TARGET: target };
  if (signIn) env[YOMI_SIGN_IN] = "1"; else delete env[YOMI_SIGN_IN];
  const r = spawnSync(SHIM, args, { encoding: "utf8", env });
  const made = readdirSync(calls).sort((a, b) => Number(a) - Number(b)).map((f) => readFileSync(join(calls, f), "utf8").split("\n").slice(0, -1));
  return { status: r.status, stderr: r.stderr, calls: made };
}

const SAVE = ["add-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "-w", "{\"token\":\"CANARY\"}", "-U", "-A"];
const SAVED = SAVE.slice(0, -1);

test("in a sign-in, an item any program could read is deleted in its keychain, then added again without -A", () => {
  const r = runWith([{ svce: "other.service", acct: "x", decrypt: ["/Applications/Other.app"] }, { svce: "dev.rikai.yomi.credentials", acct: "line", decrypt: null }], SAVE, true);
  assert.equal(r.status, 0);
  assert.deepEqual(r.calls, [
    ["dump-keychain", "-a"],
    ["delete-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", LOGIN_KEYCHAIN],
    SAVED,
  ]);
  assert.match(r.stderr, /dev\.rikai\.yomi\.credentials \(line\) let any program read it: deleted, and saved again trusting \/usr\/bin\/security alone/);
  assert.doesNotMatch(r.stderr, /CANARY/, "the password is never said");
  // In whichever keychain it is.
  const elsewhere = runWith([{ svce: "dev.rikai.yomi.credentials", acct: "line", keychain: "/Users/someone/Library/Keychains/other.keychain-db", decrypt: null }], SAVE, true);
  assert.deepEqual(elsewhere.calls[1], ["delete-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "/Users/someone/Library/Keychains/other.keychain-db"]);
});

test("in a sign-in, an item whose access list is as it should be is not deleted; nor one that is not there yet", () => {
  for (const items of [
    [{ svce: "dev.rikai.yomi.credentials", acct: "line", decrypt: ["/usr/bin/security"] }],
    [{ svce: "dev.rikai.yomi.credentials", acct: "line", decrypt: [] }],
    [],
    // Another item open to any program, or the same service for another account, is not this one.
    [{ svce: "other.service", acct: "line", decrypt: null }, { svce: "dev.rikai.yomi.credentials", acct: "someone-else", decrypt: null }, { svce: "dev.rikai.yomi.credentials", acct: "line", decrypt: ["/usr/bin/security"] }],
  ]) {
    const r = runWith(items, SAVE, true);
    assert.deepEqual(r.calls, [["dump-keychain", "-a"], SAVED], JSON.stringify(items));
    assert.equal(r.stderr, "");
  }
});

test("outside a sign-in (yomi serve refreshing its token), nothing is ever deleted, open to all or not", () => {
  const open: Item[] = [{ svce: "dev.rikai.yomi.credentials", acct: "line", decrypt: null }];
  assert.deepEqual(runWith(open, SAVE, false).calls, [SAVED]);
  // And in a sign-in, nothing but saving looks at the access list: other commands go on as they came.
  for (const args of [["find-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line", "-w"], ["delete-generic-password", "-s", "dev.rikai.yomi.credentials", "-a", "line"]]) {
    assert.deepEqual(runWith(open, args, true).calls, [args]);
  }
});

test("only Yomi's login is started as a sign-in: its serve, and the hub's own environment, are not", async () => {
  assert.equal(YOMI_SIGN_IN, "ATRIUM_YOMI_SIGN_IN");
  const launch = kinds(tmp("atrium-data-")).find((k) => k.id === "line")!.launch({});
  assert.equal(launch.env![YOMI_SIGN_IN], undefined, "serve is not");
  assert.equal(process.env[YOMI_SIGN_IN], undefined);
  const data = tmp("atrium-data-"), dir = join(data, "tools/yomi/node_modules/@rikaidev/yomi"), seen = join(data, "flag.txt");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "run.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(seen)}, String(process.env.${"ATRIUM_YOMI_SIGN_IN"}));\nprocess.exit(1);\n`);
  await lineSignIn(join(dir, "run.mjs"), "", { say: () => {}, open: () => {} }).catch(() => {});
  assert.equal(readFileSync(seen, "utf8"), "1", "login is");
});

test("the shim says what is left: the item still trusts /usr/bin/security", () => {
  const text = readFileSync(SHIM, "utf8");
  assert.match(text, /still trusts \/usr\/bin\/security, so a program on this Mac that runs\n# `security find-generic-password -w` can still read it/);
});
