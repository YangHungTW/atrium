// One hub per data folder. Two hubs on the same folder would both restore the same employees
// and both type into the same terminals; the second one is refused here instead.
import { readFileSync, rmSync, writeFileSync } from "node:fs";

export interface Lock { pid: number; url: string; at: number }

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
};

/**
 * Take the lock file, or throw naming the hub that holds it. A file left by a hub that is
 * gone (a crash) is taken over. Returns the function that gives the lock back.
 */
export function takeLock(file: string, url: string, pid = process.pid, over = false): () => void {
  let held: Lock | undefined;
  try { held = JSON.parse(readFileSync(file, "utf8")); } catch {}
  if (held && held.pid !== pid && Number.isInteger(held.pid) && alive(held.pid))
    throw new Error(`another Openplan hub (pid ${held.pid}, ${held.url}) already runs on this data folder; stop it first, or give this one its own OPENPLAN_DATA`);
  try {
    writeFileSync(file, JSON.stringify({ pid, url, at: Date.now() } satisfies Lock), { flag: held || over ? "w" : "wx" });
  } catch (e: any) {
    // Another hub wrote it between our read and our write (it is then found alive), or the file is not a lock at all.
    if (e?.code === "EEXIST" && !over) return takeLock(file, url, pid, true);
    throw e;
  }
  return () => {
    try { if ((JSON.parse(readFileSync(file, "utf8")) as Lock).pid === pid) rmSync(file); } catch {}
  };
}
