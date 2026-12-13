// Which models each vendor's CLI can run, asked of the CLIs themselves:
//   Claude Code  has no such command: the aliases it takes, each the newest of its kind
//   Codex        `codex debug models`   → JSON; those its own picker lists
//   agy          `agy models`           → "id<TAB>name" a line
//   Pi           `pi --list-models`     → a table, provider and model first; only of providers signed in to
// Checked against Claude Code 2.1.346, codex-cli 0.169.0, agy 1.5.30 and pi 1.5.2.
import type { Platform } from "../core/types.ts";
import { run } from "./accounts.ts";

export interface Model { id: string; label: string }

/** A model's id goes on a CLI's command line: it starts with a letter or digit, so it is never read as an option. */
export function checkModel(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !/^[A-Za-z0-9][\w.:/@[\]+-]{0,119}$/.test(v.trim())) throw new Error("not a model's name");
  return v.trim();
}

export const CLAUDE_MODELS: Model[] = [["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"], ["fable", "Fable"]].map(([id, l]) => ({ id, label: `${l} (latest)` }));

export function codexModels(out: string): Model[] {
  const all = JSON.parse(out)?.models;
  return Array.isArray(all) ? all.filter((m) => typeof m?.slug === "string" && m.visibility === "list").map((m) => ({ id: m.slug, label: String(m.display_name ?? m.slug) })) : [];
}
export const agyModels = (out: string): Model[] =>
  out.split("\n").flatMap((l) => { const m = /^([\w.:/-]+)\t+(.+?)\s*$/.exec(l); return m ? [{ id: m[1], label: m[2] }] : []; });
export function piModels(out: string): Model[] {
  const rows = out.split("\n").map((l) => l.trim().split(/\s{2,}/)), head = rows.findIndex((r) => r[0] === "provider" && r[1] === "model");
  return head < 0 ? [] : rows.slice(head + 1).filter((r) => r.length > 2).map(([p, m]) => ({ id: `${p}/${m}`, label: `${m} (${p})` }));
}

const KEPT_MS = 10 * 60_000;
const kept = new Map<Platform, { at: number; list: Promise<Model[]> }>();

/** The models of a platform, kept for ten minutes; none when its CLI does not say (missing, signed out). */
export function modelsOf(platform: Platform, now = Date.now()): Promise<Model[]> {
  const have = kept.get(platform);
  if (have && now - have.at < KEPT_MS) return have.list;
  const ask = async (): Promise<Model[]> => {
    if (platform === "claude") return CLAUDE_MODELS;
    if (platform === "codex") return codexModels((await run("codex", ["debug", "models"], process.env)).stdout);
    if (platform === "agy") return agyModels((await run("agy", ["models"], process.env)).stdout);
    return piModels((await run("pi", ["--list-models"], process.env)).stdout);
  };
  const list = ask().catch(() => []).then((l) => { if (!l.length) kept.delete(platform); return l; });
  kept.set(platform, { at: now, list });
  return list;
}
