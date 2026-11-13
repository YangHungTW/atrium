// The vendor accounts, worded the same way wherever they show: one light per platform and a
// few words about its usage limits. The rows come from the hub (`Account` in src/core/types.ts).

/** What to type in a terminal to sign in. The office does not sign anyone in itself. */
export const SIGN_IN = { claude: "claude auth login", codex: "codex login", agy: "agy" };

/** A window's length said briefly: "5h", "week", "3d", with the vendor's own name when it has one. */
export function windowName(l) {
  const m = l.windowMins;
  const length = !m ? "" : m === 10080 ? "week" : m % 1440 === 0 ? `${m / 1440}d` : m % 60 === 0 ? `${m / 60}h` : `${m}min`;
  return [length, l.label].filter(Boolean).join(" ") || "limit";
}

/** The limits whose window has not started over yet: after that, what was heard says nothing about now. */
export const current = (a, now = Date.now()) => (a?.limits ?? []).filter((l) => !l.resetsAt || l.resetsAt > now);

/**
 * The light: "ok" signed in, "low" a limit is nearly used up, "stop" signed out or a limit
 * is reached, "off" the CLI is not installed, the check failed or has not come back yet.
 */
export function light(a, now) {
  if (!a || a.state === "missing" || a.state === "unknown") return "off";
  if (a.state === "out") return "stop";
  const limits = current(a, now);
  return limits.some((l) => l.state === "reached") ? "stop" : limits.some((l) => l.state === "warning") ? "low" : "ok";
}

const used = (l) => (l.usedPercent !== undefined ? `${Math.round(l.usedPercent)}%` : l.state === "ok" ? "ok" : l.state === "warning" ? "nearly used up" : "used up");

/** The few words next to the light: "ChatGPT Plus · 5h 37% · week 86% used". */
export function summary(a, now) {
  if (!a) return "checking…";
  if (a.state === "out") return "signed out";
  if (a.state === "missing") return "not installed";
  if (a.state === "unknown") return "could not check";
  const limits = current(a, now);
  const words = [a.plan, ...limits.map((l) => `${windowName(l)} ${used(l)}`)].filter(Boolean).join(" · ") || "signed in";
  return limits.some((l) => l.usedPercent !== undefined) ? `${words} used` : words;
}

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** A time today as a clock time, any other day with its weekday. */
const when = (t, now = Date.now()) => (new Date(t).toDateString() === new Date(now).toDateString() ? clock(t) : new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }));

/** The long form, for a tooltip. `name` is the platform as the user knows it ("Codex"). */
export function explain(a, name, now = Date.now()) {
  if (!a) return `Asking the ${name} CLI whether it is signed in…`;
  const checked = `Checked ${clock(a.checkedAt)}.`;
  if (a.state === "out") return `${name} is not signed in on this machine. Sign in from a terminal:\n  ${SIGN_IN[a.platform]}\nThe office does not sign in for you. ${checked}`;
  if (a.state === "missing") return `The ${a.platform} command was not found. Install it, or point OPENPLAN_${a.platform.toUpperCase()}_BIN at it. ${checked}`;
  if (a.state === "unknown") return `Could not tell whether ${name} is signed in: ${a.detail ?? "the check failed"}. ${checked}`;
  const lines = [`${name} is signed in${a.plan ? ` (${a.plan})` : ""}.`];
  const limits = current(a, now);
  for (const l of limits) {
    const state = l.usedPercent !== undefined ? `${Math.round(l.usedPercent)}% used` : l.state === "ok" ? "within the limit" : l.state === "warning" ? "nearly used up" : "used up";
    lines.push(`${windowName(l)} window: ${state}${l.resetsAt ? `, starts over ${when(l.resetsAt, now)}` : ""}${l.state === "reached" ? " (no more work on this account until then)" : ""}`);
  }
  if (!limits.length) lines.push(a.platform === "claude" ? "Claude Code says how its limits stand only while one of its agents is working." : a.platform === "agy" ? "Antigravity's CLI does not say how much of its limits is used." : "No usage limits reported.");
  lines.push(limits.length && a.limitsAt ? `Limits as of ${clock(a.limitsAt)}. ${checked}` : checked);
  return lines.join("\n");
}
