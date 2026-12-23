// 停止, in the head of a person's panel: asking the office to have someone at work stop (POST /api/interrupt
// { employeeId }, as the old page does, and as there without asking again first). What came of it is said beside the
// button, in the user's words; what was not done is not tried again by itself.
import { useCallback, useEffect, useRef, useState } from "./lib.js";

export const STOP = "停止";
/** How long the office has to answer (ms), and how long what was done stays said (ms). */
export const STOP_WAIT = 20_000, STOP_SHOWN = 6_000;
/** Done: what is said. */
export const stopped = (name) => `請 ${name} 停下來了`;
/** Why it was not done, in the user's words: `status` 0 when the office was not reached, -1 when it did not answer in time. */
export function whyNotStopped(status, error) {
  const not = "沒有請他停下來";
  if (status === 0) return `連不到 Atrium，${not}。連上後再按一次。`;
  if (status === -1) return `Atrium ${STOP_WAIT / 1000} 秒沒有回應，${not}。可以再按一次。`;
  if (status === 401) return `這個瀏覽器還沒有登入，${not}。到舊畫面登入後再按一次。`;
  return `辦公室沒有收下（${String(error ?? "").slice(0, 300) || `回了 ${status}`}），${not}。可以再按一次。`;
}
/** Asks the office, once: { ok: true }, or { ok: false, why } with why in the user's words. */
export async function askStop(id, win = globalThis) {
  let r;
  try {
    r = await win.fetch("/api/interrupt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ employeeId: id }), signal: win.AbortSignal?.timeout?.(STOP_WAIT) });
  } catch (e) {
    return { ok: false, why: whyNotStopped(e?.name === "TimeoutError" ? -1 : 0) };
  }
  if (r.ok) return { ok: true };
  let error;
  try { error = (await r.json())?.error; } catch {}
  return { ok: false, why: whyNotStopped(r.status, error) };
}

/**
 * 停止 for the person `id`, named `name`, whose state is `key` (state.js): { busy, said, press }. `busy`: asked and not
 * answered yet, and pressing again asks nothing. `said`: { ok, text } beside the button, gone when their state changes or
 * another person is shown; what was done goes by itself after a few seconds, what was not stays until pressed again.
 */
export function useStop(id, name, key) {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState(null), asking = useRef(false), shown = useRef(null);
  useEffect(() => { setSaid(null); return () => clearTimeout(shown.current); }, [id, key]);
  const press = useCallback(async () => {
    if (asking.current || !id) return;
    asking.current = true;
    clearTimeout(shown.current);
    setBusy(true);
    setSaid(null);
    const a = await askStop(id);
    asking.current = false;
    setBusy(false);
    setSaid(a.ok ? { ok: true, text: stopped(name) } : { ok: false, text: a.why });
    if (a.ok) shown.current = setTimeout(() => setSaid(null), STOP_SHOWN);
  }, [id, name]);
  return { busy, said, press };
}
