// Two-step verification bound to a Login as the user binds it on this computer, for the tests
// that sign in from another computer: since it is bound, other computers sign in with a code too.
import { Login, totp, unbase32 } from "../src/hub/login.ts";

const STEP_MS = 30_000;

/**
 * Bind two-step verification: `code()` gives a code of the app not given before, of the window
 * around now (each signs in once); `backup` the backup codes the binding gave.
 */
export function bindTwoStep(login: Login, now: () => number = Date.now): { code(): string; backup: string[]; secret: string } {
  const { secret } = login.startTwoStep();
  const key = unbase32(secret), given = new Set<number>();
  const code = () => {
    const step = Math.floor(now() / STEP_MS);
    for (const s of [step, step + 1, step - 1]) if (!given.has(s)) { given.add(s); return totp(key, s * STEP_MS); }
    throw new Error("every code of the window around now was given: move the clock on");
  };
  const backup = login.finishTwoStep(code());
  if (!backup) throw new Error("two-step verification was not bound");
  return { code, backup, secret };
}
