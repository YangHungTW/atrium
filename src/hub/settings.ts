// The office's rules that the user changes while it runs: which vendor may do what, how much
// may run at once, when a task is given up on. Kept in the store; every change is checked
// here, so a screen can send whatever the user typed.
import type { Platform, PlatformSettings, ReminderSettings, Settings } from "../core/types.ts";

export const ALL_PLATFORMS: Platform[] = ["claude", "codex", "agy", "pi"];

const platform = (): PlatformSettings => ({ enabled: true, manager: true, worker: true, checker: true, maxConcurrent: 3 });

export function defaultSettings(): Settings {
  return {
    platforms: { claude: platform(), codex: platform(), agy: platform(), pi: platform() },
    maxConcurrent: 6,
    taskTimeoutMin: 60,
    waitingAlertMin: 3,
    independentChecks: true,
    reviewer: { platform: "claude", minLines: 80 },
    autoApprove: false,
    teamIdleMin: 20,
    notify: true,
    language: "en",
    reminders: defaultReminders(),
  };
}

export const defaultReminders = (): ReminderSettings => ({
  thresholds: [3, 6],
  staleHours: 24,
  repeatHours: 4,
  quiet: { from: "22:00", to: "09:00" },
  banner: true,
  mac: true,
});

const int = (v: unknown, name: string, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
};
const bool = (v: unknown, name: string): boolean => {
  if (typeof v !== "boolean") throw new Error(`${name} must be true or false`);
  return v;
};
const clock = (v: unknown, name: string): string => {
  const m = typeof v === "string" ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`${name} must be a time of day, HH:MM`);
  return `${m[1].padStart(2, "0")}:${m[2]}`;
};

function mergeReminders(to: ReminderSettings, v: unknown): void {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("reminders must be an object");
  for (const [f, x] of Object.entries(v as object)) {
    const name = `reminders.${f}`;
    if (f === "thresholds") {
      if (!Array.isArray(x) || x.length > 10) throw new Error(`${name} must be a list of at most 10 counts`);
      to.thresholds = [...new Set(x.map((n) => int(n, name, 1, 10_000)))].sort((a, b) => a - b);
    } else if (f === "staleHours") to.staleHours = int(x, name, 0, 24 * 30);
    else if (f === "repeatHours") to.repeatHours = int(x, name, 0, 24 * 7);
    else if (f === "quiet") {
      if (x === null) to.quiet = null;
      else if (typeof x !== "object" || Array.isArray(x)) throw new Error(`${name} must be { from, to } or null`);
      else {
        const q = x as Record<string, unknown>;
        for (const k of Object.keys(q)) if (k !== "from" && k !== "to") throw new Error(`unknown setting: ${name}.${k}`);
        const from = clock(q.from ?? to.quiet?.from, `${name}.from`), till = clock(q.to ?? to.quiet?.to, `${name}.to`);
        if (from === till) throw new Error(`${name} must start and end at different times (null for none)`);
        to.quiet = { from, to: till };
      }
    } else if (f === "banner" || f === "mac") to[f] = bool(x, name);
    else throw new Error(`unknown setting: ${name}`);
  }
}

/**
 * `current` with `patch` laid over it. Only what the patch names changes; an unknown name or a
 * value that makes no sense throws, and nothing is changed then. Also reads what was stored
 * by an older version: whatever is missing there gets its default.
 */
export function mergeSettings(current: Settings, patch: any): Settings {
  const next: Settings = structuredClone(current);
  next.reminders ??= defaultReminders();
  if (patch === null || typeof patch !== "object") throw new Error("settings must be an object");
  for (const [k, v] of Object.entries(patch)) {
    if (k === "maxConcurrent") next.maxConcurrent = int(v, k, 1, 32);
    else if (k === "taskTimeoutMin") next.taskTimeoutMin = int(v, k, 0, 24 * 60);
    else if (k === "waitingAlertMin") next.waitingAlertMin = int(v, k, 0, 24 * 60);
    else if (k === "independentChecks") next.independentChecks = bool(v, k);
    else if (k === "reviewer") {
      if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("reviewer must be { platform, minLines }");
      next.reviewer = { ...(next.reviewer ?? defaultSettings().reviewer) };
      for (const [f, x] of Object.entries(v as object)) {
        if (f === "platform") {
          if (x !== "off" && !ALL_PLATFORMS.includes(x as Platform)) throw new Error(`reviewer.platform must be off or one of ${ALL_PLATFORMS.join(", ")}`);
          next.reviewer.platform = x as Platform | "off";
        } else if (f === "minLines") next.reviewer.minLines = int(x, "reviewer.minLines", 0, 100_000);
        else throw new Error(`unknown setting: reviewer.${f}`);
      }
    }
    else if (k === "autoApprove") next.autoApprove = bool(v, k);
    else if (k === "notify") next.notify = bool(v, k);
    else if (k === "language") { if (v !== "en" && v !== "zh-TW") throw new Error("language must be en or zh-TW"); next.language = v; }
    else if (k === "teamIdleMin") next.teamIdleMin = int(v, k, 0, 24 * 60);
    else if (k === "reminders") mergeReminders(next.reminders, v);
    else if (k === "appPage") {
      // "old" is the default, kept as nothing at all: settings stored before there were two pages say the same.
      if (v === "new") next.appPage = "new";
      else if (v === "old" || v === null) delete next.appPage;
      else throw new Error("appPage must be old or new");
    }
    else if (k === "officeTrust") {
      // null: back to the default (DEFAULT_TRUST); which ids are teams is the hub's to check.
      if (v === null) delete next.officeTrust;
      else if (Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim())) {
        const ids = [...new Set(v.map((x: string) => x.trim()))];
        if (ids.length > 50) throw new Error("officeTrust holds at most 50 offices");
        next.officeTrust = ids;
      } else throw new Error("officeTrust must be a list of office ids, or null for the default");
    }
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
