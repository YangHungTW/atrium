// A usage limit, read from what an agent's terminal last said. The vendors' programs say it in
// words when an account has used up what its plan allows, and most of the time when that
// starts over:
//   Claude Code  "You've hit your 5-hour limit · resets 12:20pm (Asia/Taipei)"
//                "Usage limit reached · limit resets 12:20pm", "… resets at 3pm", "… resets Dec 5, 9am (UTC)"
//   Codex        "You've hit your usage limit. … Try again at 12:20 PM."
//                "… or try again at Dec 5th, 2026 9:00 AM."
//                "⚠ Individual quota reached. Please upgrade your subscription … Resets in 116h11m57s."
// The hub reads only this much of it: that it happened, and until when.
// An account that must sign in again says so too ("⚠ Sign-in update needed … Run /logout …"):
// no limit and no time, but it cannot work either (`signInNeeded`).

/** That an account's (or a specific model's) usage is used up, and when it starts over: absent when the words did not say, or not so that it can be read. */
export interface Spent {
  until?: number;
  /** Model named in the limit message (e.g. "Fable", "Opus"), when the limit is per-model rather than platform-wide. */
  model?: string;
}

const HIT = /you(?:'|’)ve hit your (?!fast\b)([\w.'’ -]{0,40}?)\blimit/i;
const REACHED = /usage limit reached|\bquota reached\b/i;
// "Resets in 116h11m57s", "Resets in 2h5m", "resets in 45m": how long from now, to the minute (seconds are left out).
const IN = /resets in\s+((?:\d+\s*[dhms]\s*)+)\b/i;
const UNIT: Record<string, number> = { d: 24 * 3600_000, h: 3600_000, m: 60_000, s: 0 };
const SIGN_IN = /sign-in update needed|your sign-in is missing permissions|please run \/login\b/i;
const KNOWN_MODEL = /\b(fable|opus|sonnet|haiku)(?:[\s-]+(\d+(?:[.-]\d+)*))?\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "resets 12:20pm (Asia/Taipei)", "resets at 3pm", "resets Dec 5, 9am", "try again at Dec 5th, 2026 9:00 AM"
const WHEN = /(?:resets(?: at)?|try again at)\s+(?:([A-Za-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:, (\d{4}))?(?:,| at)? )?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?(?:\s*\(([A-Za-z_+-]+(?:\/[A-Za-z_+-]+)*)\))?/i;
const DAY = 24 * 3600_000;

/** Extract a known model family (optionally with version, e.g. "Fable", "Opus 5.5") from the qualifier before "limit"; undefined for anything else. */
function modelOf(qualifier: string): string | undefined {
  const m = KNOWN_MODEL.exec(qualifier);
  if (!m) return undefined;
  return m[2] ? `${m[1]} ${m[2].replace(/-/g, ".")}` : m[1];
}

const modelTokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t && t !== "claude");

/**
 * Whether a configured/observed model name (e.g. "claude-fable-5-2", "fable", "Opus 5.5")
 * matches a model-specific limit name (e.g. "Fable", "Opus 5.5").
 */
export function modelMatches(configured: string | undefined, limited: string): boolean {
  if (!configured) return false;
  const a = modelTokens(configured), b = modelTokens(limited);
  if (!a.length || !b.length) return false;
  const contains = (hay: string[], needle: string[]) => {
    for (let i = 0; i <= hay.length - needle.length; i++) {
      if (needle.every((tok, j) => hay[i + j] === tok)) return true;
    }
    return false;
  };
  return contains(a, b) || contains(b, a);
}

/** The moment a clock in `zone` shows this date and time (the hub's own zone when it is none that is known). */
function moment(year: number, month: number, day: number, hour: number, minute: number, zone?: string): number {
  if (!zone) return new Date(year, month, day, hour, minute).getTime();
  const wall = Date.UTC(year, month, day, hour, minute);
  // What the zone's clock shows at a moment, read as if it were UTC: the difference is how far the zone is ahead.
  const ahead = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at;
  };
  const first = wall - ahead(wall);
  return wall - ahead(first); // once more, for the days the zone's clocks are put forward or back
}

/** The date a clock in `zone` shows at a moment. */
function dateIn(at: number, zone?: string): { year: number; month: number; day: number } {
  if (!zone) { const d = new Date(at); return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() }; }
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return { year: p.year, month: p.month - 1, day: p.day };
}

/**
 * Whether these words (the end of a turn that gave no report) say that the account's usage is
 * used up, and until when. A time without a date is the next time a clock shows it; a time
 * that cannot be read, or one further off than any limit lasts, is no time at all.
 */
export function spent(text: string, now = Date.now()): Spent | undefined {
  const hit = HIT.exec(text);
  if (!hit && !REACHED.test(text)) return undefined;
  const model = hit ? modelOf(hit[1]) : undefined;
  const base: Spent = model ? { model } : {};
  const m = WHEN.exec(text);
  if (!m) {
    const later = IN.exec(text);
    const ms = later ? [...later[1].matchAll(/(\d+)\s*([dhms])/gi)].reduce((sum, [, n, u]) => sum + Number(n) * UNIT[u.toLowerCase()], 0) : 0;
    return ms > 0 && ms <= 32 * DAY ? { ...base, until: now + ms } : base;
  }
  const [, mon, dayOf, yearOf, h, min, half, named] = m;
  let zone: string | undefined = named;
  if (zone) try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { zone = undefined; }
  const hour = (Number(h) % 12) + (half.toLowerCase() === "p" ? 12 : 0), minute = Number(min ?? 0);
  if (Number(h) < 1 || Number(h) > 12 || minute > 59) return base;
  const today = dateIn(now, zone);
  let until: number;
  if (mon) {
    const month = MONTHS.indexOf(mon.toLowerCase());
    if (month < 0) return base;
    until = moment(yearOf ? Number(yearOf) : today.year, month, Number(dayOf), hour, minute, zone);
    if (!yearOf && until <= now) until = moment(today.year + 1, month, Number(dayOf), hour, minute, zone);
  } else {
    until = moment(today.year, today.month, today.day, hour, minute, zone);
    if (until <= now) until = moment(today.year, today.month, today.day + 1, hour, minute, zone);
  }
  return Number.isFinite(until) && until > now && until - now <= 32 * DAY ? { ...base, until } : base;
}

/**
 * Whether these words (the end of a turn that gave no report) say that the account must be
 * signed in again before it can work: not a usage limit, and with no time when it is over.
 */
export function signInNeeded(text: string): boolean {
  return SIGN_IN.test(text);
}
