// When a routine runs, as the user writes it and as the hub reads it: times of day
// ("08:00, 17:30"), or an interval ("every 30m", inside "09:00-18:00" when given), on every
// day or on the days named ("weekdays", "mon-fri", "sat,sun").
import type { Routine } from "../core/types.ts";

export type When = Pick<Routine, "at" | "every" | "from" | "to" | "days">;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const clock = (s: string): string | undefined => {
  const m = TIME.exec(s);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : undefined;
};
const HELP = `write when as times of day ("08:00" or "08:00, 17:30") or an interval ("every 30m", "every 2h 09:00-18:00"), with "weekdays", "weekends" or days ("mon-fri", "sat,sun") when it is not every day`;

/** What the user typed, as a schedule. Throws, saying how to write one, when it is none. */
export function parseWhen(input: string): When {
  const times: string[] = [], days = new Set<number>();
  let every: number | undefined, from: string | undefined, to: string | undefined;
  const text = String(input ?? "").toLowerCase().replace(/[，、]/g, ",").replace(/\s*-\s*/g, "-").replace(/every\s+/g, "every:").trim();
  for (const tok of text.split(/[\s,]+/).filter(Boolean)) {
    const ev = /^every:(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)?$/.exec(tok);
    const range = tok.split("-");
    if (ev) every = Number(ev[1]) * (ev[2]?.startsWith("h") ? 60 : 1);
    else if (clock(tok)) times.push(clock(tok)!);
    else if (range.length === 2 && clock(range[0]) && clock(range[1])) { from = clock(range[0]); to = clock(range[1]); }
    else if (tok === "daily" || tok === "everyday") continue;
    else if (tok === "weekdays") [1, 2, 3, 4, 5].forEach((d) => days.add(d));
    else if (tok === "weekends") [0, 6].forEach((d) => days.add(d));
    else if (range.length === 2 && DAYS.includes(range[0].slice(0, 3)) && DAYS.includes(range[1].slice(0, 3))) {
      for (let d = DAYS.indexOf(range[0].slice(0, 3)); ; d = (d + 1) % 7) { days.add(d); if (d === DAYS.indexOf(range[1].slice(0, 3))) break; }
    } else if (DAYS.includes(tok.slice(0, 3)) && /^[a-z]+$/.test(tok)) days.add(DAYS.indexOf(tok.slice(0, 3)));
    else throw new Error(`"${tok}" is not a time: ${HELP}`);
  }
  if (every !== undefined) {
    if (times.length) throw new Error(`either times of day or an interval, not both: ${HELP}`);
    if (every < 5 || every > 24 * 60) throw new Error("an interval is from 5 minutes to 24 hours");
  } else {
    if (!times.length) throw new Error(`a routine needs a time: ${HELP}`);
    if (from) throw new Error(`"${from}-${to}" goes with an interval: ${HELP}`);
  }
  return { at: [...new Set(times)].sort().join(","), every, from: every ? from : undefined, to: every ? to : undefined, days: days.size && days.size < 7 ? [...days].sort() : undefined };
}

/** A schedule in words, in the form parseWhen reads. */
export function whenText(r: When): string {
  const days = !r.days?.length ? "" : r.days.join() === "1,2,3,4,5" ? " weekdays" : r.days.join() === "0,6" ? " weekends" : ` ${r.days.map((d) => DAYS[d]).join(",")}`;
  if (r.every) return `every ${r.every % 60 ? `${r.every}m` : `${r.every / 60}h`}${r.from && r.to ? ` ${r.from}-${r.to}` : ""}${days}`;
  return `${r.at.split(",").join(", ")}${days}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Whether the routine is to run now, and what to keep so that it does not run for the same
 * time twice. A time of day that passed while the hub was off still runs once, that day.
 */
export function due(r: Routine, now: Date): Pick<Routine, "lastRun" | "lastAt"> | undefined {
  if (!r.enabled || (r.days?.length && !r.days.includes(now.getDay()))) return;
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  if (r.every) {
    // A window that passes midnight ("22:00-06:00") is the time outside its inverse.
    if (r.from && r.to && !(r.from <= r.to ? time >= r.from && time <= r.to : time >= r.from || time <= r.to)) return;
    return r.lastAt !== undefined && now.getTime() - r.lastAt < r.every * 60_000 ? undefined : { lastAt: now.getTime(), lastRun: `${today} ${time}` };
  }
  const slot = r.at.split(",").filter((t) => t && t <= time).at(-1);
  if (!slot) return;
  const key = `${today} ${slot}`;
  // Older routines kept only the date: that day is done.
  return r.lastRun === today || (r.lastRun ?? "") >= key ? undefined : { lastRun: key };
}

/**
 * When the routine is next given, to the minute, as the clock reads `due`: the first minute from
 * `now` on (now itself when one is owed) within eight days; nothing when it is off or none comes.
 * It is not marked as run here: what `due` would keep is left out.
 */
export function nextRun(r: Routine, now: Date): number | undefined {
  if (!r.enabled) return undefined;
  // Given on the sweep after its minute comes: an interval is counted from the minute it last ran in.
  const at = r.lastAt === undefined ? r : { ...r, lastAt: r.lastAt - (r.lastAt % 60_000) };
  const t = new Date(now);
  t.setSeconds(0, 0);
  for (let i = 0; i <= 8 * 24 * 60; i++, t.setMinutes(t.getMinutes() + 1)) if (due(at, t)) return t.getTime();
  return undefined;
}
