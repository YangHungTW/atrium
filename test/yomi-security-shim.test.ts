// Yomi's keychain writes go through bin/yomi-shims/security. (2026-12-07: after a LINE sign-in
// the Mac asked for its password six times in a row, "為什麼登入後 mac 會連續跳 access key 的
// allow confirm?": Yomi updates its item with `security add-generic-password … -U -A`, and -A sets
// the item's access list again each time.) The shim passes everything on but that lone -A, and the
// hub starts Yomi, both `serve` and `login`, with the shim's folder first on its PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { YOMI_SHIMS, kinds, lineSignIn, yomiPath } from "../src/hub/connect.ts";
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
