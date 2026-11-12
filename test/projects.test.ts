import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { defaultProjectsRoot, findProjects, resolveProject } from "../src/hub/projects.ts";
import { tmp } from "./repo.ts";

/** A projects root: two top-level repos, one nested under a client folder, a plain folder and noise. */
function makeRoot(): string {
  const root = tmp("openplan-root-");
  const repo = (rel: string, age: number) => {
    mkdirSync(join(root, rel, ".git"), { recursive: true });
    const when = new Date(Date.now() - age * 1000);
    utimesSync(join(root, rel, ".git"), when, when);
  };
  repo("blog", 300);
  repo("Openplan", 10);
  repo("clients/acme/site", 200);
  repo("clients/blog", 400);
  repo("Openplan/vendor-lib", 1); // inside a project: not a project of its own
  repo("deep/a/b/c", 1); // too deep
  repo(".hidden", 1);
  repo("node_modules/pkg", 1);
  mkdirSync(join(root, "notes/drafts"), { recursive: true });
  symlinkSync(join(root, "blog"), join(root, "blog-link"));
  return root;
}

test("findProjects lists repositories two levels down and plain top-level folders, most recently active first", () => {
  const root = makeRoot();
  const found = findProjects(root);
  assert.deepEqual(found.filter((p) => p.git).map((p) => p.name), ["Openplan", "blog", "clients/blog"]);
  assert.deepEqual(found.filter((p) => !p.git).map((p) => p.name).sort(), ["deep", "notes"]);
  assert.equal(found.find((p) => p.name === "blog")?.path, join(root, "blog"));
  assert.deepEqual(findProjects(root, 3).filter((p) => p.git).map((p) => p.name), ["Openplan", "clients/acme/site", "blog", "clients/blog"]);
  assert.equal(findProjects(root, 2, 2).length, 2, "the limit caps the walk");
  assert.deepEqual(findProjects(join(root, "missing")), []);
  assert.deepEqual(findProjects(join(root, "blog")).map((p) => p.name), ["blog"], "a root that is itself a repository is the one project");
});

test("resolveProject takes a name, the last part of a name, a path or a folder under the root", () => {
  const root = makeRoot(), projects = findProjects(root);
  const to = (s: string) => resolveProject(projects, root, s);
  assert.equal(to("openplan"), join(root, "Openplan"), "case does not matter");
  assert.equal(to(" clients/blog/ "), join(root, "clients/blog"));
  assert.equal(to("blog"), join(root, "blog"), "an exact name wins over another project's last part");
  assert.equal(to("/somewhere/else"), "/somewhere/else", "an absolute path is taken as it is");
  assert.equal(to("notes/drafts"), join(root, "notes/drafts"), "a folder under the root that is not a project");
  assert.throws(() => to("plan"), /no project called "plan".*Close: Openplan/);
  assert.throws(() => to("../outside"), /no project called/);
  assert.throws(() => to("  "), /no project given/);
  const twins = [...projects, { name: "other/blog", path: join(root, "other/blog"), git: true, activeAt: 0 }].filter((p) => p.name !== "blog");
  assert.throws(() => resolveProject(twins, root, "blog"), /matches several projects: clients\/blog, other\/blog/);
});

test("defaultProjectsRoot prefers a Projects folder and falls back to the home folder", () => {
  const home = tmp("openplan-home-");
  assert.equal(defaultProjectsRoot(home), home);
  mkdirSync(join(home, "code"));
  assert.equal(defaultProjectsRoot(home), join(home, "code"));
  mkdirSync(join(home, "Projects"));
  assert.equal(defaultProjectsRoot(home), join(home, "Projects"));
});
