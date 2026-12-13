// Where an office's projects come from (hub.ts cloneProject, makeProject, githubRepos, saveOffice):
// a folder of the projects root and nothing outside it, a repository of the user's on GitHub cloned
// with gh, or a new one made here. gh is a fake: nothing here reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Hub, type GhResult } from "../src/hub/hub.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { git, repoOf, tryGit } from "../src/hub/git.ts";
import { Login } from "../src/hub/login.ts";
import { githubRepoOf, parseRepo } from "../src/hub/projects.ts";
import { createHubHttpServer } from "../src/hub/server.ts";
import { Store } from "../src/hub/store.ts";
import { Uploads } from "../src/hub/uploads.ts";
import { tmp } from "./repo.ts";

const file = (name: string) => readFileSync(new URL(`../src/hub/${name}`, import.meta.url), "utf8");
const I18N = new Function(`${file("i18n.js")}; return I18N;`)() as { lang: string; tr(s: string): string };
I18N.lang = "zh-TW";

type Auth = "ready" | "logged_out" | "missing" | "error";
const REPOS = [
  { name: "shop", nameWithOwner: "octo/shop", description: "the shop", isPrivate: true, updatedAt: "2026-12-01T00:00:00Z", defaultBranchRef: { name: "main" }, url: "https://github.com/octo/shop" },
  { name: "blog", nameWithOwner: "octo/blog", description: null, isPrivate: false, updatedAt: "2026-11-01T00:00:00Z", defaultBranchRef: { name: "" }, url: "https://github.com/octo/blog" },
  { name: "tools", nameWithOwner: "octo/tools", description: "", isPrivate: false, updatedAt: "2026-10-01T00:00:00Z", defaultBranchRef: null, url: "https://github.com/octo/tools" },
];

/** An agent that only says it is there. */
class Fake implements AgentAdapter {
  events = emitter<AgentEvent>();
  platform: Platform;
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt() {}
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

/** A git repository at `dir` (made if need be) with one commit and, when given, a GitHub origin. */
function repoAt(dir: string, origin?: string): void {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "README.md"), "# x\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "first"]);
  if (origin) git(dir, ["remote", "add", "origin", origin]);
}

/** A projects root and a hub on it, with a gh that answers as told and writes down what it was asked. */
function setup(opts: { auth?: Auth; cloneFails?: boolean; createFails?: boolean } = {}) {
  const root = tmp("atrium-src-"), calls: string[][] = [];
  let auth: Auth = opts.auth ?? "ready";
  const ghAsync = async (args: string[]): Promise<GhResult> => {
    calls.push(args);
    if (auth === "missing") return { ok: false, missing: true, out: "", err: "spawn gh ENOENT" };
    if (args[0] === "auth") {
      if (auth === "ready") return { ok: true, out: "github.com\n  ✓ Logged in to github.com account octo (keyring)", err: "" };
      if (auth === "logged_out") return { ok: false, out: "", err: "You are not logged into any GitHub hosts. To log in, run: gh auth login" };
      return { ok: false, out: "", err: "error connecting to api.github.com" };
    }
    if (args[0] === "repo" && args[1] === "list") return { ok: true, out: JSON.stringify(REPOS), err: "" };
    if (args[0] === "repo" && args[1] === "clone") {
      const dest = args[3];
      if (opts.cloneFails) { writeFileSync(join(dest, "half"), "x"); return { ok: false, out: "", err: "fatal: repository not found" }; }
      repoAt(dest, `https://github.com/${args[2]}.git`);
      return { ok: true, out: "", err: "" };
    }
    if (args[0] === "repo" && args[1] === "create") return opts.createFails ? { ok: false, out: "", err: "HTTP 422: name already exists on this account" } : { ok: true, out: `https://github.com/octo/${args[2]}`, err: "" };
    return { ok: false, out: "", err: `unexpected gh ${args.join(" ")}` };
  };
  const hub = new Hub({ store: new Store(":memory:"), projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null", ghAsync, createAdapter: (p) => new Fake(p) });
  return { hub, root, calls, setAuth: (a: Auth) => { auth = a; } };
}

test("a new project of an office comes from the projects folder: not from above it, nor through a link out of it", () => {
  const { hub, root } = setup();
  mkdirSync(join(root, "shop"));
  const outside = tmp("atrium-outside-");
  symlinkSync(outside, join(root, "escape"));
  const o = hub.saveOffice({ name: "Team", projects: ["shop"] });
  assert.deepEqual(o.projects, [join(root, "shop")]);
  for (const bad of [outside, join(root, ".."), join(root, "escape"), `${root}/shop/../../${outside.split("/").pop()}`, "/etc"])
    assert.throws(() => hub.saveOffice({ id: o.id, projects: [join(root, "shop"), bad] }), /is not in the projects folder/, bad);
  assert.deepEqual(hub.offices.find((x) => x.id === o.id)!.projects, [join(root, "shop")], "a refused change changes nothing");
  assert.equal(I18N.tr(`${outside} is not in the projects folder ${root}: an office is given projects from there only`), `${outside} 不在專案資料夾 ${root} 裡：office 只能從那裡挑專案`);
});

test("a project an office had from before, outside the folder, is kept and can be taken away", () => {
  const root = tmp("atrium-src-"), outside = tmp("atrium-outside-"), store = new Store(":memory:");
  mkdirSync(join(root, "shop"));
  store.set("offices", [{ id: "old", name: "Old", projects: [outside] }]);
  const hub = new Hub({ store, projectsRoot: root, hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null" });
  assert.deepEqual(hub.saveOffice({ id: "old", projects: [outside, "shop"] }).projects, [outside, join(root, "shop")]);
  assert.deepEqual(hub.saveOffice({ id: "old", projects: ["shop"] }).projects, [join(root, "shop")]);
  assert.throws(() => hub.saveOffice({ id: "old", projects: [outside] }), /is not in the projects folder/, "once taken away, it is not given back from outside");
});

test("repositories are named owner/name and nothing else", () => {
  assert.deepEqual(parseRepo(" octo/shop "), { owner: "octo", name: "shop" });
  assert.deepEqual(parseRepo("a.b/c_d-e.f"), { owner: "a.b", name: "c_d-e.f" });
  for (const bad of ["", "shop", "a/b/c", "-o/x", "o/-x", "./x", "o/..", "../x", "https://github.com/a/b", "git@github.com:a/b", "a/b c", "a\\b", `a/${"x".repeat(101)}`, "o/x;rm"])
    assert.throws(() => parseRepo(bad), /owner\/name/, bad);
  assert.equal(githubRepoOf("https://github.com/Octo/Shop.git"), "octo/shop");
  assert.equal(githubRepoOf("git@github.com:octo/shop.git"), "octo/shop");
  assert.equal(githubRepoOf("ssh://git@github.com/octo/shop"), "octo/shop");
  assert.equal(githubRepoOf("https://gitlab.com/octo/shop.git"), undefined);
});

test("GitHub: whether gh can be used, and the repositories with the project here that holds each", async () => {
  const { hub, root, setAuth, calls } = setup({ auth: "missing" });
  assert.deepEqual(await hub.githubRepos(), { status: "missing" });
  setAuth("logged_out");
  assert.equal((await hub.githubRepos()).status, "logged_out");
  setAuth("error");
  assert.equal((await hub.githubRepos()).status, "error");
  setAuth("ready");
  repoAt(join(root, "my-shop"), "git@github.com:octo/shop.git"); // held by its origin, under another name
  repoAt(join(root, "blog")); // held by its folder's name
  const team = hub.saveOffice({ name: "Team", projects: ["my-shop"] });
  const got = await hub.githubRepos();
  assert.equal(got.status, "ready");
  assert.equal(got.login, "octo");
  assert.deepEqual(got.repos!.map((r) => [r.nameWithOwner, r.localPath, r.office, r.isPrivate, r.defaultBranch, r.description]), [
    ["octo/shop", join(root, "my-shop"), team.name, true, "main", "the shop"],
    ["octo/blog", join(root, "blog"), null, false, null, ""],
    ["octo/tools", null, null, false, null, ""],
  ]);
  assert.ok(calls.some((a) => a.join(" ").startsWith("repo list --limit 100 --json name,nameWithOwner,description,isPrivate,updatedAt,defaultBranchRef,url")));
  // The status alone is asked at most once a minute.
  const before = calls.length;
  await hub.githubStatus(); await hub.githubStatus();
  assert.equal(calls.length, before);
});

test("clone: into the projects root with gh (no submodules), given to its office; in the way, refused, failed", async () => {
  const { hub, root, calls } = setup();
  const team = hub.saveOffice({ name: "Team" });
  const r = await hub.cloneProject({ repo: "octo/shop", officeId: team.id });
  assert.equal(r.project, join(root, "shop"));
  assert.equal(r.hasCommit, true);
  assert.equal(r.office, "Team");
  assert.deepEqual(hub.offices.find((o) => o.id === team.id)!.projects, [join(root, "shop")]);
  assert.deepEqual(calls.find((a) => a[1] === "clone"), ["repo", "clone", "octo/shop", join(root, "shop"), "--", "--no-recurse-submodules"]);
  assert.ok(r.projects.some((p) => p.path === join(root, "shop") && p.git));
  // Under a name of its own.
  assert.equal((await hub.cloneProject({ repo: "octo/shop", dirName: "shop-2" })).project, join(root, "shop-2"));
  // Something there already: 409, and it is left as it was.
  await assert.rejects(hub.cloneProject({ repo: "octo/shop" }), (e: any) => e.status === 409 && e.why === "exists");
  assert.equal(I18N.tr(`${join(root, "shop")} already exists: choose another name, or pick it from the folders that are there`), `${join(root, "shop")} 已經存在：換一個名稱，或直接從現有資料夾選它`);
  // What is not owner/name, or not a plain folder name, is refused before gh is asked.
  const asked = calls.length;
  for (const repo of ["-x/y", "x/-y", "https://evil.example/x/y", "x/../y", "x/.."]) await assert.rejects(hub.cloneProject({ repo }), (e: any) => e.status === 400 && e.why === "repo", repo);
  for (const dirName of ["../up", "a/b", "-x", ".hidden", "x".repeat(65)]) await assert.rejects(hub.cloneProject({ repo: "octo/tools", dirName }), (e: any) => e.status === 400 && e.why === "name", dirName);
  await assert.rejects(hub.cloneProject({ repo: "octo/tools", officeId: "main" }), (e: any) => e.why === "office");
  await assert.rejects(hub.cloneProject({ repo: "octo/tools", officeId: "nope" }), (e: any) => e.why === "office");
  assert.equal(calls.length, asked);
  assert.equal(existsSync(join(root, "tools")), false);
});

test("clone: a failed one leaves nothing behind; gh not signed in is said before anything is made", async () => {
  const failing = setup({ cloneFails: true });
  await assert.rejects(failing.hub.cloneProject({ repo: "octo/shop" }), (e: any) => e.status === 502 && e.why === "clone" && /repository not found/.test(e.message));
  assert.equal(existsSync(join(failing.root, "shop")), false);
  const out = setup({ auth: "logged_out" });
  await assert.rejects(out.hub.cloneProject({ repo: "octo/shop" }), (e: any) => e.status === 409 && e.why === "github" && /gh auth login/.test(e.message));
  assert.equal(existsSync(join(out.root, "shop")), false);
  assert.equal(I18N.tr("gh is not signed in to GitHub: run gh auth login in a terminal on this computer, then try again"), "gh 還沒有登入 GitHub：在這台電腦的終端機執行 gh auth login，再試一次");
});

test("create: a folder, a README and a first commit on main (a repository worktrees can be made from); GitHub only when asked", async () => {
  const { hub, root, calls } = setup();
  const team = hub.saveOffice({ name: "Team" });
  const r = await hub.makeProject({ name: "site", officeId: team.id });
  assert.equal(r.project, join(root, "site"));
  assert.equal(r.office, "Team");
  assert.equal(readFileSync(join(root, "site", "README.md"), "utf8"), "# site\n");
  assert.ok(repoOf(join(root, "site")), "a repository with a commit");
  assert.equal(tryGit(join(root, "site"), ["symbolic-ref", "--short", "HEAD"]).out, "main");
  assert.equal(tryGit(join(root, "site"), ["rev-list", "--count", "HEAD"]).out, "1");
  assert.equal(calls.filter((a) => a[0] === "repo").length, 0, "GitHub is not asked unless asked for");
  await assert.rejects(hub.makeProject({ name: "site" }), (e: any) => e.status === 409 && e.why === "exists");
  for (const name of ["../x", "", "-a", "a b", "x/y"]) await assert.rejects(hub.makeProject({ name }), (e: any) => e.status === 400 && e.why === "name", name);
  const g = await hub.makeProject({ name: "site2", github: true });
  assert.equal(g.github, "https://github.com/octo/site2");
  assert.deepEqual(calls.find((a) => a[1] === "create"), ["repo", "create", "site2", "--private", "--source", ".", "--remote", "origin", "--push"]);
});

test("create: GitHub that fails or is not signed in leaves no folder behind", async () => {
  const failing = setup({ createFails: true });
  await assert.rejects(failing.hub.makeProject({ name: "site", github: true }), (e: any) => e.status === 502 && e.why === "github");
  assert.equal(existsSync(join(failing.root, "site")), false);
  const out = setup({ auth: "missing" });
  await assert.rejects(out.hub.makeProject({ name: "site", github: true }), (e: any) => e.status === 409 && e.why === "github" && /not installed/.test(e.message));
  assert.equal(existsSync(join(out.root, "site")), false);
});

test("the front desk's create_project makes the same repository as the page does", async () => {
  const { hub, root } = setup();
  const desk = await hub.hire({ platform: "claude", role: "desk" });
  assert.match(hub.createProject(desk.id, "desk-made"), /not on GitHub/);
  assert.ok(repoOf(join(root, "desk-made")));
  assert.match(hub.createProject(desk.id, "desk-made"), /already exists/);
  assert.match(hub.createProject(desk.id, "../x"), /A project's name is its folder's name/);
});

test("over HTTP: only a browser signed in on this computer clones or makes one; through a proxy, nothing; never an agent's tool", async (t) => {
  const { hub, root } = setup();
  const data = tmp("atrium-src-server-");
  const login = new Login(join(data, "login.json"));
  const uploads = new Uploads({ dir: join(data, "uploads"), store: new Store(":memory:") });
  const hosts = new Set<string>();
  const server = createHubHttpServer({ hub, login, uploads, hosts, hubUrl: "http://127.0.0.1:0" });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port, base = `http://127.0.0.1:${port}`;
  hosts.add(`127.0.0.1:${port}`);
  t.after(() => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }));
  const ask = (method: string, path: string, opts: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) => fetch(base + path, {
    method,
    headers: { ...(opts.body === undefined ? {} : { "content-type": "application/json" }), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.headers ?? {}) },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  const deciding: [string, unknown][] = [["/api/projects/clone", { repo: "octo/shop" }], ["/api/projects/create", { name: "site" }]];
  for (const [path, body] of deciding) {
    assert.equal((await ask("POST", path, { body })).status, 401, `${path}, not signed in`);
    assert.equal((await ask("POST", path, { body, headers: { "x-forwarded-for": "203.0.113.9" } })).status, 403, `${path}, through a proxy`);
  }
  assert.equal((await ask("GET", "/api/projects/github")).status, 401);
  assert.equal(existsSync(join(root, "shop")) || existsSync(join(root, "site")), false, "nothing refused was made");

  const cookie = `atrium_here_${port}=${login.useCode(login.newCode())}`;
  // From another site's page, refused even with the session.
  assert.equal((await ask("POST", "/api/projects/create", { body: { name: "site" }, cookie, headers: { origin: "https://evil.example" } })).status, 403);
  const list = await (await ask("GET", "/api/projects", { cookie })).json() as any;
  assert.deepEqual(list.github, { status: "ready", login: "octo" });
  assert.equal(list.root, root);
  assert.ok(Array.isArray(list.projects));
  assert.equal(((await (await ask("GET", "/api/projects/github", { cookie })).json()) as any).repos.length, 3);
  const team = hub.saveOffice({ name: "Team" });
  const made = await ask("POST", "/api/projects/create", { body: { name: "site", officeId: team.id }, cookie });
  assert.equal(made.status, 200);
  assert.equal(((await made.json()) as any).office, "Team");
  const again = await ask("POST", "/api/projects/create", { body: { name: "site" }, cookie });
  assert.equal(again.status, 409);
  assert.equal(((await again.json()) as any).why, "exists");
  const cloned = await ask("POST", "/api/projects/clone", { body: { repo: "octo/shop" }, cookie });
  assert.equal(cloned.status, 200);
  assert.equal(((await cloned.json()) as any).hasCommit, true);
  assert.equal((await ask("POST", "/api/projects/clone", { body: { repo: "https://github.com/octo/shop" }, cookie })).status, 400);
  // The office's state says nothing new.
  assert.equal("github" in (((await (await ask("GET", "/api/state", { cookie })).json()) as any)), false);
  // No agent's tool reaches these.
  assert.doesNotMatch(file("office-mcp.ts"), /projects\/clone|projects\/create|clone_project/);
});
