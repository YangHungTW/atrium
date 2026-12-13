// Finding the user's projects under one root folder, so that neither the user nor the
// manager has to type a path: "the atrium project" is enough to hire someone there.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface Project {
  /** Path relative to the projects root (the full path for a folder outside it). */
  name: string;
  path: string;
  /** Whether it is a git checkout; workers only get their own worktree in those. */
  git: boolean;
  /** When it was last worked in: the git index for a checkout, else the folder itself. */
  activeAt: number;
}

const SKIP = new Set(["node_modules", "vendor", "dist", "build", "target"]);
const mtime = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
const isDir = (path: string): boolean => Boolean(statSync(path, { throwIfNoEntry: false })?.isDirectory());

/** Where projects usually live, when the user has not said: the first of these that exists, else the home folder. */
export function defaultProjectsRoot(home = homedir()): string {
  for (const name of ["Projects", "projects", "code", "src", "dev", "Developer", "workspace"]) if (isDir(join(home, name))) return join(home, name);
  return home;
}

/**
 * The projects under `root`, most recently active first. A project is a folder holding a
 * `.git`, at most `depth` levels down (so `client/app` is found, an app's submodules are
 * not); a direct child of the root without any repository inside counts too, as a plain
 * folder. Hidden folders, dependency folders and symlinks are not entered.
 */
export function findProjects(root: string, depth = 2, limit = 200): Project[] {
  const found: Project[] = [];
  const visit = (dir: string, level: number): boolean => {
    if (found.length >= limit) return true;
    if (statSync(join(dir, ".git"), { throwIfNoEntry: false })) {
      found.push({ name: relative(root, dir) || basename(dir), path: dir, git: true, activeAt: mtime(join(dir, ".git", "index")) || mtime(join(dir, ".git")) });
      return true;
    }
    if (level >= depth) return false;
    let names: string[] = [];
    try {
      names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SKIP.has(d.name)).map((d) => d.name).sort();
    } catch {} // unreadable folder: nothing in it for us
    let any = false;
    for (const name of names) {
      const child = join(dir, name), before = found.length;
      if (visit(child, level + 1)) any = true;
      else if (level === 0 && found.length === before && found.length < limit) {
        found.push({ name, path: child, git: false, activeAt: mtime(child) });
        any = true;
      }
    }
    return any;
  };
  if (isDir(root)) visit(root, 0);
  return found.sort((a, b) => b.activeAt - a.activeAt || a.name.localeCompare(b.name));
}

/**
 * The folder a loosely given project means: an absolute path (or ~/…) as it is, else a
 * project by its name or by the last part of its name, ignoring case, else a folder under
 * the root. Throws with the candidates when nothing or more than one thing matches.
 */
export function resolveProject(projects: Project[], root: string, input: string): string {
  const raw = input.trim().replace(/[\\/]+$/, "") || input.trim();
  if (!raw) throw new Error("no project given");
  if (raw === "~" || raw.startsWith("~/")) return resolve(homedir(), raw.slice(2));
  if (isAbsolute(raw)) return resolve(raw);
  const want = raw.toLowerCase();
  const exact = projects.filter((p) => p.name.toLowerCase() === want);
  if (exact.length === 1) return exact[0].path;
  const byBase = projects.filter((p) => basename(p.path).toLowerCase() === want);
  if (byBase.length === 1) return byBase[0].path;
  if (byBase.length > 1) throw new Error(`"${raw}" matches several projects: ${byBase.map((p) => p.name).join(", ")}. Say which one.`);
  const under = resolve(root, raw);
  if ((under === root || under.startsWith(root + sep)) && isDir(under)) return under;
  const close = projects.filter((p) => p.name.toLowerCase().includes(want) || want.includes(basename(p.path).toLowerCase())).slice(0, 8);
  throw new Error(`no project called "${raw}" under ${root}.${close.length ? ` Close: ${close.map((p) => p.name).join(", ")}.` : ""}`);
}

/** A project made or cloned here is a folder right under the root, named like this (also what the front desk's create_project takes). */
export const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** One part of a GitHub repository's owner/name: letters, digits, dot, dash, underscore; not ".", "..", nor starting with a dash (it would read as an option). */
const REPO_PART = /^(?!-)(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;

/** An error the hub answers with its own status (409: something is in the way) and a `why` the page can tell apart. */
export class ProjectError extends Error {
  readonly status: number;
  readonly why: string;
  constructor(status: number, why: string, message: string) {
    super(message);
    this.status = status;
    this.why = why;
  }
}

/** `owner/name` of a GitHub repository, given exactly so: no address, no other host, no third part. */
export function parseRepo(input: unknown): { owner: string; name: string } {
  const parts = String(input ?? "").trim().split("/");
  if (parts.length !== 2 || !parts.every((p) => REPO_PART.test(p))) throw new ProjectError(400, "repo", "a repository is given as owner/name: letters, digits, dot, dash and underscore, neither part starting with a dash");
  return { owner: parts[0], name: parts[1] };
}

/** `owner/name` (in lower case) of a GitHub remote's URL, in any of the forms git writes it; undefined for another host. */
export function githubRepoOf(url: string): string | undefined {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : undefined;
}

/** Whether `path` is a folder that, once its links are followed, lies strictly inside `root` (followed too). */
export function folderInside(root: string, path: string): boolean {
  try {
    const real = realpathSync(path);
    return statSync(real).isDirectory() && real.startsWith(realpathSync(root) + sep);
  } catch {
    return false;
  }
}
