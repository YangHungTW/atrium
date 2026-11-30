// The office's rules that the user changes while it runs: which vendor may do what, how much
// may run at once, when a task is given up on. Kept in the store; every change is checked
// here, so a screen can send whatever the user typed.
import type { Platform, PlatformSettings, Settings } from "../core/types.ts";

export const ALL_PLATFORMS: Platform[] = ["claude", "codex", "agy", "pi"];

const platform = (): PlatformSettings => ({ enabled: true, manager: true, worker: true, checker: true, maxConcurrent: 3 });

export function defaultSettings(): Settings {
  return {
    platforms: { claude: platform(), codex: platform(), agy: platform(), pi: platform() },
    maxConcurrent: 6,
    taskTimeoutMin: 60,
    waitingAlertMin: 3,
    independentChecks: true,
    autoApprove: false,
    teamIdleMin: 20,
    notify: true,
    language: "en",
  };
}

const int = (v: unknown, name: string, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
};
const bool = (v: unknown, name: string): boolean => {
  if (typeof v !== "boolean") throw new Error(`${name} must be true or false`);
  return v;
};

/**
 * `current` with `patch` laid over it. Only what the patch names changes; an unknown name or a
 * value that makes no sense throws, and nothing is changed then. Also reads what was stored
 * by an older version: whatever is missing there gets its default.
 */
export function mergeSettings(current: Settings, patch: any): Settings {
  const next: Settings = structuredClone(current);
  if (patch === null || typeof patch !== "object") throw new Error("settings must be an object");
  for (const [k, v] of Object.entries(patch)) {
    if (k === "maxConcurrent") next.maxConcurrent = int(v, k, 1, 32);
    else if (k === "taskTimeoutMin") next.taskTimeoutMin = int(v, k, 0, 24 * 60);
    else if (k === "waitingAlertMin") next.waitingAlertMin = int(v, k, 0, 24 * 60);
    else if (k === "independentChecks") next.independentChecks = bool(v, k);
    else if (k === "autoApprove") next.autoApprove = bool(v, k);
    else if (k === "notify") next.notify = bool(v, k);
    else if (k === "language") { if (v !== "en" && v !== "zh-TW") throw new Error("language must be en or zh-TW"); next.language = v; }
    else if (k === "teamIdleMin") next.teamIdleMin = int(v, k, 0, 24 * 60);
    else if (k === "platforms") {
      if (v === null || typeof v !== "object") throw new Error("platforms must be an object");
      for (const [name, p] of Object.entries(v as object)) {
        if (!ALL_PLATFORMS.includes(name as Platform)) throw new Error(`unknown platform: ${name}`);
        if (p === null || typeof p !== "object") throw new Error(`platforms.${name} must be an object`);
        const to = next.platforms[name as Platform];
        for (const [f, x] of Object.entries(p as object)) {
          if (f === "enabled" || f === "manager" || f === "worker" || f === "checker") to[f] = bool(x, `${name}.${f}`);
          else if (f === "chrome") to.chrome = bool(x, `${name}.${f}`);
          else if (f === "maxConcurrent") to.maxConcurrent = int(x, `${name}.${f}`, 1, 32);
          else if (f === "model") to.model = typeof x === "string" && x.trim() ? x.trim().slice(0, 120) : undefined;
          else throw new Error(`unknown setting: ${name}.${f}`);
        }
      }
    } else throw new Error(`unknown setting: ${k}`);
  }
  return next;
}

/** What the store holds, made whole: stored values that no longer make sense fall back to the defaults. */
export function loadSettings(stored: unknown): Settings {
  try { return stored ? mergeSettings(defaultSettings(), stored) : defaultSettings(); } catch { return defaultSettings(); }
}
