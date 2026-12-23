// How the reports are read on /app2, worked out and not drawn: the list (the newest ones and the earlier pages read
// after them), its two parts, how many are not read, what one line says, who said it, and what went wrong in a
// routine's run. Read from GET /api/reports (src/hub/reports.ts, ReportLine) and GET /api/state, and nothing else.
// Functions of what they are given and nothing of the browser's: a test asks them directly (test/web-reports.test.ts).
//
// A report's words (its one sentence, its text, what it asks of the user, its tags) are text and only text: they come
// back to the letter, not cut and not changed, and nothing in them is read as markup.
//
// What went wrong is said in the old page's own words: lastSaid() of ui/duties.js gives the English, tr() of ui/i18n.js
// the page's language (app2.html loads /i18n.js before its modules). Both are only read here, so the two pages say it alike.
import { lastSaid, AGAIN } from "../ui/duties.js";
import { tr } from "../ui/i18n.js";
import { PLATFORMS } from "../ui/people.js";

/** How many reports the office gives at once, and how many more each press of 更早的回報 reads (the old page's). */
export const PAGE = 30;
/** What a line says of a run that left no word at all. */
export const NO_WORD = "結束了，沒有留下回報";
/** What to do about a run that went wrong for no reason the user can mend first: where the old page says AGAIN. */
export const TRY_AGAIN = "到設定的例行工作，可以按「立刻執行」再試一次。";

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" ? v : "");

/**
 * The list as it is drawn: the newest reports and then the earlier pages read in (`extra`), newest first. One id is one
 * report: the first met is kept, so the newest reading of it wins over an earlier page's.
 */
export function listOf(reports, extra) {
  const seen = new Set(), out = [];
  for (const r of [...arr(reports), ...arr(extra)]) {
    if (!r || typeof r.id !== "string" || seen.has(r.id)) continue;
    seen.add(r.id); out.push(r);
  }
  return out.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

/** The list in its two parts: the reports that still ask something of the user (待回覆) stand first, then the rest. */
export function partsOf(list) {
  const owed = [], rest = [];
  for (const r of arr(list)) (r?.owed ? owed : rest).push(r);
  return { owed, rest };
}

/** Of the list: how many reports, how many not read, how many that wait for the user's answer. */
export function countsOf(list) {
  let unread = 0, owed = 0;
  for (const r of arr(list)) { if (!r?.read) unread++; if (r?.owed) owed++; }
  return { all: arr(list).length, unread, owed };
}

/** How long ago, as the old page writes it: 5m, 2h, 3d. */
export function since(at, now = Date.now()) {
  const m = Math.max(0, Math.round((now - at) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

/** Who said it, in a word: the front desk, a routine, whoever holds a post, or an office's manager. */
export function roleOf(r, state) {
  if (r?.role === "desk") return "前台";
  if (r?.run) return "例行工作";
  return arr(state?.offices).find((o) => o?.id === r?.officeId)?.standing ? "值班" : "負責人";
}

/**
 * What went wrong in a routine's run, in three sentences of the page's language: what it came to (`status`), why
 * (`why`) and what to do (`todo`); `connect` when that is done in a connection's settings. null: it did its work.
 */
export function troubleOf(r) {
  if (!r?.trouble) return null;
  const said = lastSaid({ last: r.trouble, office: r.office }, (id) => PLATFORMS[id]?.name ?? id);
  if (said.tone !== "bad") return null;
  return {
    status: tr(said.status), why: said.why ? tr(said.why) : "",
    todo: said.todo === AGAIN ? TRY_AGAIN : said.todo ? tr(said.todo) : "",
    ...(said.connect ? { connect: true } : {}),
  };
}

/**
 * One line of the list, as it is drawn. `said` is its one sentence and `from` where that came from, in the old page's
 * order: the run's own sentence ("gist"), else why it went wrong ("trouble"), else its text ("text"), else NO_WORD
 * ("none"). `status` is what a run that went wrong came to (before the sentence), `needs` what the user still has to do.
 */
export function rowOf(r, state, now = Date.now()) {
  const bad = troubleOf(r), gist = str(r?.gist), text = str(r?.text);
  const [said, from] = gist ? [gist, "gist"] : bad?.why ? [bad.why, "trouble"] : text ? [text, "text"] : [NO_WORD, "none"];
  return {
    id: r.id, at: r.at, employeeId: r.employeeId, name: str(r.name), seed: r.seed, platform: r.platform,
    office: r.role === "desk" ? "前台" : str(r.office), role: roleOf(r, state), ago: since(r.at, now),
    status: bad?.status ?? "", said, from,
    needs: r.owed ? str(r.needs) : "", owed: !!r.owed,
    tags: arr(r.tags).filter((t) => typeof t === "string"), read: !!r.read,
  };
}

/**
 * What a line is drawn from, as one string: the report's words, whether it is read and still waits, and the state its
 * person is in now (`who`: that person on the floor, or nothing once they left). Two alike are drawn alike, so a line
 * whose string did not change is not drawn again.
 */
export function drawnOf(r, who) {
  return JSON.stringify([r?.id, r?.at, r?.name, r?.role, r?.office, r?.officeId, r?.run, r?.gist, r?.text, r?.needs, !!r?.owed, !!r?.read,
    r?.tags, r?.trouble, r?.docs, who?.state ?? null, who?.name ?? null]);
}
