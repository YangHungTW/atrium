// The indicators every screen shows beside the people, worked out the same way everywhere: the web
// pages draw them with CSS, Herdr's board mod with GPUI's own shapes. Pure, so node tests it.
//
// No furniture: a room is its people and these readouts.
//   tone(m)            the colour a person is drawn in: work, check, wait, idle
//   planSegments(plan) one segment an item: done, active, fail, skip, todo
//   heartbeat(levels)  the office's activity as a line (an SVG path), flat when nothing happens
//   restOf(m)          how long someone has been free, and whether they are "asleep" (over 10 minutes)

/** A person's tone: what colour their ring, readouts and room take. */
export function tone(m) {
  if (m.state === "waiting") return "wait";
  if (m.state === "working") return String(m.tag ?? "").startsWith("檢查") ? "check" : "work";
  return "idle";
}

/** The plan's items as segments, in order. An item with a task and no end is under way. */
export function planSegments(plan) {
  return (plan?.items ?? []).map((i) =>
    i.status === "done" ? "done"
      : i.status === "failed" || i.status === "blocked" ? "fail"
        : i.status === "cancelled" ? "skip"
          : i.taskId || i.status === "running" ? "active" : "todo");
}

/**
 * The heartbeat: one beat a sample, a spike as tall as what happened, a flat line in between.
 * `levels`: numbers ≥ 0 (changes seen at each look). Returns the path's d, in a w×h box.
 */
export function heartbeat(levels, w = 160, h = 24) {
  const n = Math.max(1, levels.length), step = w / n, mid = h / 2;
  let d = `M0 ${mid}`;
  levels.forEach((v, i) => {
    const x = i * step;
    if (!(v > 0)) { d += `L${(x + step).toFixed(1)} ${mid}`; return; }
    const amp = Math.min(mid - 1, 3 + v * 4);
    d += `L${(x + step * 0.3).toFixed(1)} ${mid}L${(x + step * 0.45).toFixed(1)} ${(mid - amp).toFixed(1)}L${(x + step * 0.6).toFixed(1)} ${(mid + amp * 0.6).toFixed(1)}L${(x + step * 0.75).toFixed(1)} ${mid}L${(x + step).toFixed(1)} ${mid}`;
  });
  return d;
}

/** Whether a heartbeat is flat: nothing happened in any of its samples. */
export const flat = (levels) => !levels.some((v) => v > 0);

/** Free for how long (minutes), and asleep past 10 minutes. Only for the free. */
export function restOf(m, now = Date.now()) {
  if (m.state !== "idle" || !m.since) return { minutes: null, asleep: false };
  const minutes = Math.max(0, Math.floor((now - m.since) / 60000));
  return { minutes, asleep: minutes >= 10 };
}
