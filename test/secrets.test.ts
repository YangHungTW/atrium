// OAuth tokens: one file per connection that only the user may read, never in the database or a page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Secrets, type OAuthSecret } from "../src/hub/secrets.ts";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { Login } from "../src/hub/login.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { Connections, type Kind } from "../src/hub/connect.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { tmp } from "./repo.ts";

const mode = (p: string) => statSync(p).mode & 0o777;
const secret: OAuthSecret = { accessToken: "CANARY-ACCESS-7f3a9c", refreshToken: "CANARY-REFRESH-51be02", tokenType: "Bearer", expiresAt: 1_900_000_000_000, scope: "read", clientId: "client-1", clientSecret: "CANARY-CLIENT-SECRET" };

test("written: <data>/connections/<id>/oauth.json, the file 0600 and its folder 0700 whatever the umask, read back as written", () => {
  const data = tmp("atrium-data-"), s = new Secrets(data);
  const was = process.umask(0);
  try { s.write("a1b2c3d4", secret); } finally { process.umask(was); }
  const file = join(data, "connections", "a1b2c3d4", "oauth.json");
  assert.equal(s.path("a1b2c3d4"), file);
  assert.equal(mode(file), 0o600);
  assert.equal(mode(join(data, "connections", "a1b2c3d4")), 0o700);
  assert.deepEqual(s.read("a1b2c3d4"), secret);
  // Written again (a renewed token): still 0600, and nothing half written left beside it.
  s.write("a1b2c3d4", { ...secret, accessToken: "renewed" });
  assert.equal(s.read("a1b2c3d4")!.accessToken, "renewed");
  assert.equal(mode(file), 0o600);
  assert.deepEqual(readdirSync(join(data, "connections", "a1b2c3d4")), ["oauth.json"]);
  assert.equal(s.read("nothing0"), undefined, "a connection with no tokens");
});

test("a folder or file others could read is made the user's own again; a link in their place is refused", () => {
  const data = tmp("atrium-data-"), s = new Secrets(data);
  mkdirSync(join(data, "connections", "loose"), { recursive: true, mode: 0o755 });
  chmodSync(join(data, "connections", "loose"), 0o755);
  s.write("loose", secret);
  assert.equal(mode(join(data, "connections", "loose")), 0o700);
  chmodSync(s.path("loose"), 0o644);
  assert.equal(s.read("loose")!.accessToken, secret.accessToken);
  assert.equal(mode(s.path("loose")), 0o600, "reading it made it 0600 again");

  const elsewhere = tmp("atrium-elsewhere-");
  mkdirSync(join(data, "connections"), { recursive: true });
  symlinkSync(elsewhere, join(data, "connections", "linked"));
  assert.throws(() => s.write("linked", secret), /is not a folder/);
  assert.deepEqual(readdirSync(elsewhere), [], "nothing was written through the link");
  mkdirSync(join(data, "connections", "filelink"));
  writeFileSync(join(elsewhere, "target.json"), JSON.stringify(secret));
  symlinkSync(join(elsewhere, "target.json"), join(data, "connections", "filelink", "oauth.json"));
  assert.throws(() => s.read("filelink"), /is not a file/);
});

test("only a connection's id names a folder: nothing outside connections/ is reached", () => {
  const s = new Secrets(tmp("atrium-data-"));
  for (const bad of ["", "../x", "a/b", "..", "x.y", "a".repeat(65)]) {
    assert.throws(() => s.write(bad, secret), /not a connection's id/, bad);
    assert.throws(() => s.read(bad), /not a connection's id/, bad);
    assert.throws(() => s.remove(bad), /not a connection's id/, bad);
  }
  assert.throws(() => s.write("ok", { accessToken: "" }), /needs its access token/);
});

test("removed: the tokens are gone, and their folder once it holds nothing else", () => {
  const data = tmp("atrium-data-"), s = new Secrets(data);
  s.write("gone", secret);
  s.remove("gone");
  assert.equal(s.read("gone"), undefined);
  assert.equal(existsSync(join(data, "connections", "gone")), false);
  s.remove("gone");
  s.write("kept", secret);
  writeFileSync(join(data, "connections", "kept", "other.db"), "");
  s.remove("kept");
  assert.equal(existsSync(s.path("kept")), false);
  assert.equal(existsSync(join(data, "connections", "kept", "other.db")), true, "what else is in the folder stays");
});

test("the tokens are in neither atrium.sqlite nor what GET /api/connections shows", async () => {
  const dir = tmp("atrium-secrets-http-");
  const store = new Store(join(dir, "atrium.sqlite"));
  const uploads = new Uploads({ dir: join(dir, "uploads"), store });
  const hub = new Hub({ store, uploads, projectsRoot: dir, postsRoot: join(dir, "posts") });
  // A service that fails to start is still connected, and kept in the store: all that is needed here.
  const kinds: Kind[] = [{ id: "remote", label: "Remote", note: "", fields: [], launch: () => ({ command: process.execPath, args: ["-e", "process.exit(1)"] }) }];
  const connections = new Connections({ store, file: () => ({}), kinds, callMs: 2000 });
  const c = await connections.add({ source: "kind:remote", name: "remote" });
  new Secrets(dir).write(c.id, secret);
  connections.update(c.id, { everyone: true });

  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login: new Login(join(dir, "login.json")), uploads, hosts, hubUrl: "http://127.0.0.1:0", port: 0, connections, isLocal: () => true, interfaces: () => [] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  hosts.add(`127.0.0.1:${port}`);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/connections`);
    assert.equal(res.status, 200);
    const page = await res.text();
    assert.match(page, new RegExp(c.id), "the connection is there");
    assert.doesNotMatch(page, /CANARY/, "no token, refresh token or client secret");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    store.close();
  }
  const db = readdirSync(dir).filter((f) => f.startsWith("atrium.sqlite")).map((f) => readFileSync(join(dir, f)).toString("latin1")).join("");
  assert.ok(db.length > 0);
  assert.doesNotMatch(db, /CANARY/, "atrium.sqlite (and its journal) holds no token");
  assert.match(readFileSync(new Secrets(dir).path(c.id), "utf8"), /CANARY-ACCESS-7f3a9c/, "it is in its own file");
});

test("no Keychain: the secrets module runs no program (no /usr/bin/security, no child process)", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/hub/secrets.ts", import.meta.url)), "utf8");
  const code = source.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.doesNotMatch(code, /child_process|\/usr\/bin\/security|["']security["']|execFile|spawn/);
});
