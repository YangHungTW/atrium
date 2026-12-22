// How one thing that waits on the user is read: which of its looks it has, whether it is the user's to
// decide, its title, its words and its buttons. Read from one card of GET /api/needs (src/hub/needs.ts,
// Need) and nothing else. Nothing is drawn here.
//
// The office writes a card for where only text goes (a chat): its words end with what to answer. A page
// has buttons for that, so those sentences are left out here and every other word is kept as it is.
// A title, an office's name and a card's words are text and only text: nothing in them is read as markup.

import { MOVED } from "./place.js";

/** The looks a card has that is the user's to decide: nothing goes on until they act. */
export const DECIDE = ["plan", "land-ready", "land-outdated", "land-clash", "stuck", "pr-ready", "pr-stuck", "question", "waiting-choice", "waiting-terminal",
  "referral", "refused", "branch-ready", "branch-failed", "branch-clash", "setup", "doc"];
/** The looks of one that only tells: it goes on by itself, or there is nothing to do about it now. */
export const TELL = ["land-empty", "land-resolving", "branch-resolving", "branch-fixing", "branch-judging", "branch-verifying", "held", "stuck-manager"];
export const SHAPES = [...DECIDE, ...TELL];

/** How much of a title, a name or a button's word is looked at and shown. */
export const TITLE_MAX = 200, NAME_MAX = 60, FIRST_MAX = 60, OPTION_MAX = 120;

const str = (v) => (typeof v === "string" ? v : "");
const optionsOf = (n) => (Array.isArray(n?.options) ? n.options.filter((o) => typeof o === "string") : []);

/** Words on one line: every run of line breaks, spaces and characters that are none to read is one space; `max` at most, "…" where cut. */
export function line(s, max = TITLE_MAX) {
  // Four times what is kept is enough to find it in: a run of spaces is not looked through to its end.
  const t = str(s).slice(0, max * 4).replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Whether the card stays where it is until the user acts on it. The same as decides() of src/hub/waiting.ts: the test holds the two together. */
export function decides(n) {
  const options = optionsOf(n);
  if (n?.kind === "held") return false;
  if (n?.kind === "stuck") return !withManager(n);
  if (n?.kind === "land") return options.length > 0;
  if (n?.kind === "branch") return options.some((o) => o === "land" || o === "send back" || o === "resolve");
  return true;
}

const begins = (title, ...heads) => heads.some((h) => title.startsWith(h));
/** How the office begins the title of a stuck plan that its manager is putting right (STUCK_MANAGER of src/hub/needs.ts), and of one that is the user's to decide. */
const STUCK_MANAGER = ["計畫卡住，等負責人處理：", "Stuck, with its manager: "], STUCK_YOURS = ["計畫卡住，等你決定：", "Stuck, yours to decide: "];
const withManager = (n) => begins(str(n?.title).slice(0, 40), ...STUCK_MANAGER);

/**
 * Which look the card has, one of SHAPES; null for a kind this page does not know. Told from its kind, the answers it
 * offers, how a pull request's id ends, and (where the office offers no answer) how its title begins, in either language.
 */
export function shapeOf(n) {
  const kind = n?.kind, options = optionsOf(n), has = (o) => options.includes(o), title = str(n?.title).slice(0, 40);
  switch (kind) {
    case "stuck": return withManager(n) ? "stuck-manager" : "stuck";
    case "plan": case "question": case "referral": case "refused": case "setup": case "doc": case "held": return kind;
    case "waiting": return options.length ? "waiting-choice" : "waiting-terminal";
    case "pr": {
      const id = str(n.id).slice(-40);
      if (id.endsWith(":ready")) return "pr-ready";
      if (/:stuck(:\d{1,9})?$/.test(id)) return "pr-stuck";
      return has("merge") ? "pr-ready" : "pr-stuck";
    }
    case "land":
      if (!options.length) return begins(title, "團隊正在解衝突", "解衝突中", "Resolving") ? "land-resolving" : "land-empty";
      return has("resolve") ? "land-clash" : has("rerun gate") ? "land-outdated" : "land-ready";
    case "branch":
      if (has("resolve")) return "branch-clash";
      if (has("send back")) return "branch-failed";
      if (has("land")) return "branch-ready";
      if (has("land anyway") || begins(title, "辦公室正在驗證", "驗證中", "Being verified")) return "branch-verifying";
      if (begins(title, "團隊正在修", "Being fixed")) return "branch-fixing";
      return begins(title, "團隊正在解衝突", "解衝突中", "Resolving") ? "branch-resolving" : "branch-judging";
    default: return null;
  }
}

/** The kinds of card that let something through (allowing, landing, a pull request) whose buttons are on this page already; the others of them are decided on the old page. */
export const HERE = ["refused", "land", "branch", "pr"];
/**
 * A card that lets something through and whose buttons are not on this page: the user's to decide, and decided on the old page.
 * That is every one of them while "gates" is not among what is written again (place.js MOVED), and after that the kinds not in HERE yet.
 */
export function gated(n) {
  const kind = n?.kind;
  if (!(kind === "refused" || kind === "land" || kind === "branch" || kind === "pr") || !decides(n)) return false;
  return !(MOVED.includes("gates") && HERE.includes(kind));
}
/** Whether the buttons of this kind of card are on this page. */
const here = (kind) => MOVED.includes("gates") && HERE.includes(kind);
/** A branch the office is still verifying, which can be landed without waiting: it only tells, and has that one button all the same. */
const unwaited = (n) => n?.kind === "branch" && shapeOf(n) === "branch-verifying" && optionsOf(n).includes("land anyway");
/** A card that lets something through and has its buttons on this page: need-gates.js draws it from its words down. */
export const gate = (n) => here(n?.kind) && (decides(n) || unwaited(n));
/** A card whose words hold what is decided by (the files that clash, what the office ran and what came of it): shown whole from the start, where it is decided here. */
export const whole = (n) => gate(n) && ["land-clash", "branch-clash", "branch-failed", "branch-verifying", "pr-stuck"].includes(shapeOf(n));
/** Where a plan's proof and changes are read (the hub's `review`, /review/<the plan's id>): as it is when it is that and nothing else, or null. */
export const reviewOf = (n) => (typeof n?.review === "string" && n.review.length <= 200 && /^\/review\/[A-Za-z0-9_.~%-]+$/.test(n.review) ? n.review : null);
/**
 * Where a pull request is on GitHub: the first thing in the card's words that begins with https://github.com/ (at the start of a line or after a
 * space) and runs to the next space. Nothing else is taken for it (another site, another way of addressing, a name before an @), and then null.
 */
export function prUrlOf(n) {
  const m = /(?:^|\s)(https:\/\/github\.com\/\S{1,400})/.exec(str(n?.text).slice(0, 4000));
  if (!m || m[1].length > 300) return null;
  try {
    const u = new URL(m[1]);
    return u.protocol === "https:" && u.hostname === "github.com" && !u.username && !u.password && !u.port ? m[1] : null;
  } catch { return null; }
}
/** The rules a refused command's card offers to allow (the hub's `rules`), as they are written; none when it offers none. */
export const rulesOf = (n) => (Array.isArray(n?.rules) ? n.rules.filter((r) => typeof r === "string" && r) : []);

/** What stands after one of the beginnings the office gives a title, or null. */
function after(title, ...heads) {
  for (const h of heads) if (title.startsWith(h)) return title.slice(h.length);
  return null;
}
/** A title that is a name and then fixed words ("Kai 提問"): the name, or null. */
function before(title, ...tails) {
  for (const t of tails) if (title.endsWith(t) && title.length > t.length) return title.slice(0, -t.length);
  return null;
}
/** "Sora's work: fix" as the office writes it in English, in the page's words. */
const work = (rest) => rest.replace(/^(.{1,80}?)'s work(?=: |$)/, "$1 的工作").replace(/^(.{1,80}? 的工作): /, "$1：");
/** Who asks, before "問你": a name stands apart from it, nobody named does not. */
const asker = (name) => (/^(有位同事|有位 agent|an agent)$/.test(name) ? "有位同事" : `${name} `);
/** The first line of a card's words, for a title. */
const first = (n) => line(str(n?.text).slice(0, 4000).split("\n").find((l) => l.trim()) ?? "", FIRST_MAX);
const withRest = (head, rest) => (rest ? `${head}：${rest}` : head);

// The office's Chinese titles are the page's own since its words were put by the glossary; an office not started again
// since, and one set to English, still give the older ones: each look knows both, and the title comes out the same.
/**
 * The card's title in the page's words, on one line. Put together from the office's title (either language) and, for a
 * question, a pick and a document, the first line of its words. A title that is not known is the office's own.
 */
export function titleOf(n, now = Date.now()) {
  const title = line(n?.title), office = line(n?.office, NAME_MAX), shape = shapeOf(n);
  let rest, name;
  switch (shape) {
    case "plan": if ((rest = after(title, "核准計畫：", "Approve plan: ")) !== null) return `核准計畫：${rest}`; break;
    case "land-ready": if ((rest = after(title, "可以合併：", "合併計畫：", "Land plan: ")) !== null) return `可以合併：${rest}`; break;
    case "land-outdated": if ((rest = after(title, "要重跑關卡才能合併：", "關卡要重跑才能合併：", "Run the gate again to land: ")) !== null) return `要重跑關卡才能合併：${rest}`; break;
    case "land-clash": if ((rest = after(title, "合併不了，和你的專案資料夾衝突：", "合併不了計畫：", "Cannot land plan: ")) !== null) return `合併不了，和你的專案資料夾衝突：${rest}`; break;
    case "land-empty": if ((rest = after(title, "計畫做完了，沒有改動要合併：", "沒有東西可以合併：", "Nothing to land: ")) !== null) return `計畫做完了，沒有改動要合併：${rest}`; break;
    case "land-resolving": if ((rest = after(title, "團隊正在解衝突：", "解衝突中：", "Resolving: ")) !== null) return `團隊正在解衝突：${rest}`; break;
    // (An office not restarted yet says only "卡住：": it is the user's to decide, as it was.)
    case "stuck":
      if ((rest = after(title, ...STUCK_YOURS)) !== null) return `計畫卡住，等你決定：${rest}`;
      if ((rest = after(title, "卡住：", "Stuck: ")) !== null) return `計畫卡住：${rest}`;
      break;
    case "stuck-manager": if ((rest = after(title, ...STUCK_MANAGER)) !== null) return `計畫卡住，等負責人處理：${rest}`; break;
    case "pr-ready": if ((rest = after(title, "PR 可以合併：", "合併 PR：", "Merge pull request: ")) !== null) return `PR 可以合併：${rest}`; break;
    case "pr-stuck": if ((rest = after(title, "PR 卡住，要你看：", "PR 需要你：", "Pull request needs you: ")) !== null) return `PR 卡住，要你看：${rest}`; break;
    case "question": if ((name = before(title, " 問你", " 提問", " asks")) !== null) return withRest(`${asker(name)}問你`, first(n)); break;
    case "waiting-choice": if ((name = before(title, " 在等你選", " waits for your pick")) !== null) return withRest(`${name} 等你選`, first(n)); break;
    case "waiting-terminal":
      if ((name = before(title, " 在終端機裡等你", " waits in its terminal")) !== null) {
        const min = Number.isFinite(n.since) && Number.isFinite(now) ? Math.max(1, Math.round((now - n.since) / 60_000)) : 0;
        return min ? `${name} 在終端機等你 ${min} 分鐘了` : `${name} 在終端機等你`;
      }
      break;
    case "referral":
      if ((rest = after(title, "轉交給 ", "Pass on to ")) !== null) return `${office || "有間辦公室"} 想轉交給 ${rest.replace(": ", "：")}`;
      if ((rest = after(title, "回答 ", "回覆給 ", "Answer to ")) !== null) return `${office || "有間辦公室"} 回答 ${rest.replace(": ", "：")}`;
      break;
    case "refused": if ((rest = after(title, `${office} 被擋下：`, `${office} 被擋：`, `${office} was refused: `)) !== null) return `${office} 被擋下：${rest}`; break;
    case "branch-ready": if ((rest = after(title, "合併 ", "Land ")) !== null) return `合併 ${work(rest)}`; break;
    case "branch-failed":
      if ((rest = after(title, "沒通過：", "Not passed: ")) !== null) return `沒通過：${work(rest)}`;
      // Its check was stopped at the time limit (OUT_OF_TIME of src/hub/needs.ts): no test is said to have failed.
      if ((rest = after(title, "超過時間：", "Out of time: ")) !== null) return `超過時間：${work(rest)}`;
      break;
    case "branch-clash": if ((rest = after(title, "合併不了 ", "Cannot land ")) !== null) return `合併不了 ${work(rest)}`; break;
    case "branch-resolving": if ((rest = after(title, "團隊正在解衝突：", "解衝突中：", "Resolving: ")) !== null) return `團隊正在解衝突：${work(rest)}`; break;
    case "branch-fixing": if ((rest = after(title, "團隊正在修：", "Being fixed: ")) !== null) return `團隊正在修：${work(rest)}`; break;
    case "branch-judging": if ((rest = after(title, "團隊正在判斷 ", "團隊判斷中：", "Being judged: ")) !== null) return `團隊正在判斷 ${work(rest)}`; break;
    case "branch-verifying": if ((rest = after(title, "辦公室正在驗證 ", "驗證中：", "Being verified: ")) !== null) return `辦公室正在驗證 ${work(rest)}`; break;
    case "setup":
      if ((name = before(title, " 沒有專案", " has no projects")) !== null) {
        // Who leads it is in the card's first words only: "Kai 負責 Shop，…".
        const text = str(n.text).slice(0, 400), lead = [` 負責 ${name}，`, ` manages ${name}, `].map((m) => text.indexOf(m)).find((i) => i > 0);
        return lead && lead <= NAME_MAX ? `${name} 還沒有專案，${line(text.slice(0, lead), NAME_MAX)} 沒辦法做事` : `${name} 還沒有專案`;
      }
      break;
    case "doc":
      if ((rest = after(title, "看文件：", "Look at: ")) !== null) {
        const text = str(n.text).slice(0, 400).split("\n")[0], by = before(text, " 請你看這份文件。", " asks you to look at this document.");
        return by !== null && by.length <= NAME_MAX ? `${by} 請你看文件：${rest}` : `請你看文件：${rest}`;
      }
      break;
    case "held":
      if ((name = before(title, " 的工作沒有開始", "'s work has not started")) !== null) {
        const limit = /同時最多 (\d{1,6}) [個位]|at most (\d{1,6}) at once/.exec(str(n.text).slice(0, 4000));
        return limit ? `${name} 的工作還沒開始：同時最多 ${limit[1] ?? limit[2]} 位在工作` : `${name} 的工作還沒開始`;
      }
      break;
  }
  return title;
}

/** Who waits in their terminal (a card of kind waiting): their name from the office's title, and their id from the card's; "" where it is not said. */
export function waiterOf(n) {
  const title = line(n?.title), id = str(n?.id).slice(0, 400), from = id.indexOf(":"), to = id.lastIndexOf(":");
  return { name: before(title, " 在終端機裡等你", " waits in its terminal", " 在等你選", " waits for your pick") ?? "", id: n?.kind === "waiting" && to > from ? id.slice(from + 1, to) : "" };
}

// ---- the card's words ---------------------------------------------------------------------

/** What the office says after "answer this": it means nothing where the answer is a button. Left out only when the sentence before it was. */
const AFTER_ANSWER = [/其他任何文字都會交給(?:主管|負責人)，當成你對這個計畫的指示。/, /Anything else goes to the manager as your word on what to do with it\./, /Or "land anyway"\./];
/** A sentence that begins with what to answer, in a line of the office's own: to its full stop. A dot inside an address or a rule ends none. */
const ANSWER_ZH = /(^|。)回答 "[^。]*。/g, ANSWER_EN = /(^|\. )Answer "(?:[^.]|\.(?! |$))*\.(?: |$)/g;
/** "press 解衝突 (or answer "resolve")": the button stays said, the word to answer goes. */
const OR_ANSWER = /（或回答 "[^"（）\n]{1,40}"）/;

/** One line of the office's own without its sentences on what to answer. */
function unasked(l) {
  let s = l.replace(OR_ANSWER, "");
  const cut = s.replace(ANSWER_ZH, "$1").replace(ANSWER_EN, "$1");
  if (cut !== s) { s = cut; for (const more of AFTER_ANSWER) s = s.replace(more, ""); }
  return s === l ? l : s.trim();
}
/** Words without the line breaks they end with. */
function unended(s) {
  let end = s.length;
  while (end > 0 && s[end - 1] === "\n") end--;
  return end === s.length ? s : s.slice(0, end);
}
/** The office's words with their last line read by unasked(): the one line where it says what to answer. A line that is left empty goes, with the empty lines before it. */
function lastUnasked(text) {
  const at = text.lastIndexOf("\n"), last = text.slice(at + 1), said = unasked(last);
  if (said === last) return text;
  return said ? text.slice(0, at + 1) + said : unended(text.slice(0, Math.max(0, at)));
}

/** The kinds whose words are the office's own and end with what to answer. A question's, a pick's and a document's are somebody's words: never touched. */
const OFFICE_WORDS = new Set(["plan", "land", "stuck", "pr", "refused", "branch"]);

/**
 * The card's words for a page: the office's, without the sentences that say what to answer where only text goes and,
 * on a plan, without the first line that asks what the title asks already. Every other line is as the office wrote it.
 * A referral is its request, whole, between the office's words before and after it.
 */
export function textOf(n) {
  const text = str(n?.text), kind = n?.kind;
  if (kind === "referral") {
    const around = Array.isArray(n.around) ? n.around.map(str) : null;
    if (typeof n.body === "string" && around?.length === 2) return [around[0], n.body, lastUnasked(around[1])].filter(Boolean).join("\n\n");
    // An office that gives the card in one: what to answer is its last line, or the one before why it waits.
    const at = text.lastIndexOf("\n");
    return at > 0 && text.slice(at + 1).startsWith("Why it waits on you: ") ? `${lastUnasked(text.slice(0, at))}${text.slice(at)}` : lastUnasked(text);
  }
  if (!OFFICE_WORDS.has(kind)) return text;
  let out = lastUnasked(text);
  if (kind === "plan") {
    const title = str(n.title);
    for (const [head, open, close] of [["核准計畫：", "Atrium：要核准計畫「", "」嗎？\n"], ["Approve plan: ", `Atrium: approve plan "`, `"?\n`]]) {
      if (!title.startsWith(head)) continue;
      const asks = open + title.slice(head.length) + close;
      if (out.startsWith(asks)) { let from = asks.length; while (out[from] === "\n") from++; out = out.slice(from); }
    }
  }
  return out;
}

// ---- the card's buttons -------------------------------------------------------------------

/**
 * One button: `label` its word; `send` the answer it gives (POST /api/needs/answer), or null when it gives none;
 * `dismiss` it puts the card aside instead (POST /api/needs/dismiss); `danger` it cannot be taken back; `reason` the
 * user writes why first, and what is sent is `send` and then their words; `own` the user writes the answer itself,
 * sent as it is; `gate` the user writes a command, and what is sent is `send` and then the command; `twice` it is pressed a second time before it is sent, and `sure` is what that second press says;
 * `always` its box is there from the start (nothing else can be done on the card).
 */
const button = (label, send, more = {}) => ({ label, send, dismiss: false, danger: false, reason: false, own: false, twice: false, ...more });
const SKIP = (sure) => button("略過", null, { dismiss: true, ...(sure ? { sure } : {}) }), GOT_IT = () => button("知道了", null, { dismiss: true }), OWN = () => button("用自己的話", "", { own: true });
/** A reason is sent after this, so that one that reads like a yes ("ok", "好") is not taken for one. */
export const REJECT = "reject: ";
/** A plan to approve: a gate command is sent after this (readPlanAnswer of src/hub/needs.ts: approved, with that gate; "none" for no gate). */
export const GATE = "gate: ", NEW_GATE = "換關卡", NO_GATE = "不用關卡", SURE_NO_GATE = "確定核准而且不跑關卡？";
/** What the office reads as no gate at all when it is written as the command. */
export const MEANS_NO_GATE = /^(none|無|不要)$/i;
/**
 * How many items a plan to approve has: the number the office gives with the card (`items`), and from an office that gives none, counted in
 * the card's words (planCard of src/hub/needs.ts: an item begins a line with "• <id>", and then, after a mark that it is a check, " → ").
 * Null when they cannot be counted: none is found, or the office cut the words short and gave no number.
 */
export function itemsOf(n) {
  if (n?.kind !== "plan") return null;
  if (planCounted(n)) return n.items;
  const text = str(n.text);
  if (planCut(n)) return null;
  const found = text.match(/^• \S{1,80}(?: \[[^\]\n]{1,12}\])? → /gm);
  return found ? found.length : null;
}
/** Whether the office cut a plan's words short (clip of src/hub/needs.ts): not every item, or not its gate, is on the card. */
export const planCut = (n) => n?.kind === "plan" && /\n… \(cut\)\n?$/.test(str(n.text).slice(-12));
/** Whether the office gave the number of a plan's items with its card (it then gives the gate too, when the plan has one). */
export const planCounted = (n) => n?.kind === "plan" && Number.isSafeInteger(n.items) && n.items > 0;
/** The gate of a plan to approve as the office gives it with the card, on one line; null when it gave none (no gate, or an office that does not say). */
export const GATE_MAX = 300;
export const planGateOf = (n) => (n?.kind === "plan" && typeof n.gate === "string" && n.gate.trim() ? line(n.gate, GATE_MAX) : null);
/** Where a plan is read whole: the office's own page for it, by the id the card has it under. Null when the id is no plan's. */
export function planPageOf(n) {
  const m = /^plan:([\w-]{1,80})$/.exec(str(n?.id).slice(0, 100));
  return n?.kind === "plan" && m ? `/review/${m[1]}` : null;
}
/** A finished plan's: what landing and a pull request ask before they are sent (the first changes the user's project folder, the second pushes), and what putting the card aside means. */
export const SURE_LAND = "確定合併進你的專案資料夾？", SURE_PR = "確定推送分支並開 PR？", SURE_STAY = "留在分支上，這張卡收起來";
/** A branch's: what landing what did not pass, landing what is not verified yet and deleting ask before they are sent. */
export const SURE_ANYWAY = "還沒通過，確定照樣合併？", SURE_UNVERIFIED = "還沒驗證完，確定照樣合併？", SURE_DELETE = "確定刪除這個分支？";
/** A pull request's: what merging it asks before it is sent (it is merged on GitHub, for everyone), and what putting the card aside means. */
export const SURE_MERGE = "確定在 GitHub 上合併這個 PR？", SURE_PR_STAY = "PR 留在 GitHub 上，這張卡收起來";
export const ALLOW = "放行", OWN_RULE = "自己寫規則", SURE_ALLOW = "確定照上面的規則放行？", SURE_OWN_RULE = "確定照你寫的規則放行？", SURE_KEEP_REFUSED = "維持不放行，這張卡收起來";

/**
 * The card's buttons that answer it or put it aside, in the order shown. What opens something else (a document, a
 * terminal, the settings, GitHub) is a link and not here. A card whose buttons are not on this page yet (gated) has none.
 */
export function actionsOf(n) {
  if (gated(n)) return [];
  const options = optionsOf(n);
  switch (shapeOf(n)) {
    // A plan to approve. Another gate, or none, approves it too: the first is written, the second asked once more.
    case "plan": return [button("核准", "approve"), button("退回", REJECT, { reason: true }), button(NEW_GATE, GATE, { gate: true }), button(NO_GATE, `${GATE}none`, { twice: true, sure: SURE_NO_GATE }), SKIP()];
    case "stuck": case "stuck-manager": return [...(options.includes("rerun gate") ? [button("重跑關卡", "rerun gate")] : []), button("取消計畫", "cancel plan", { danger: true, twice: true }), OWN()];
    case "question": return [...options.map((o) => button(line(o, OPTION_MAX) || o.slice(0, OPTION_MAX), o)), OWN()];
    case "waiting-choice": return options.map((o) => button(line(o, OPTION_MAX) || o.slice(0, OPTION_MAX), o));
    case "referral": return [button("同意轉交", "approve"), button("不轉交", REJECT, { reason: true })];
    case "doc": return [button("看過了", "seen")];
    // A finished plan. Landing and a pull request are asked once more; running the gate again and asking the team to resolve change nothing of the user's.
    case "land-ready": return [button("合併", "land", { twice: true, sure: SURE_LAND }), ...(options.includes("open pr") ? [button("改開 PR", "open pr", { twice: true, sure: SURE_PR })] : []), SKIP(SURE_STAY)];
    case "land-outdated": return [button("重跑關卡", "rerun gate"), SKIP(SURE_STAY)];
    case "land-clash": return [button("解衝突", "resolve"), SKIP(SURE_STAY)];
    // A plan out as a pull request: merged on GitHub, asked once more. One that does not get there by itself is dealt with on GitHub or from the review: nothing to answer.
    case "pr-ready": return [...(options.includes("merge") ? [button("在 GitHub 合併", "merge", { twice: true, sure: SURE_MERGE })] : []), SKIP(SURE_PR_STAY)];
    case "pr-stuck": return [SKIP(SURE_PR_STAY)];
    // Work on a branch of its own, outside a plan: what the office offers and nothing else. Landing and deleting are asked once more; the rest changes nothing of the user's.
    case "branch-ready": case "branch-failed": case "branch-clash": case "branch-verifying": {
      if (!gate(n)) return [];
      const has = (o) => options.includes(o), failed = shapeOf(n) === "branch-failed", told = !decides(n);
      return [
        ...(has("resolve") ? [button("解衝突", "resolve")] : []),
        ...(has("send back") ? [button("退回", "send back")] : []),
        ...(has("land") ? [button("合併", "land", { twice: true, sure: SURE_LAND })] : []),
        ...(has("land anyway") ? [button("照樣合併", "land anyway", { twice: true, sure: failed ? SURE_ANYWAY : SURE_UNVERIFIED })] : []),
        ...(told ? [] : [
          ...(has("recheck") ? [button("重新驗收", "recheck")] : []),
          ...(has("judge") ? [button("請團隊判斷", "judge")] : []),
          ...(has("delete branch") ? [button("刪除分支", "delete branch", { danger: true, twice: true, sure: SURE_DELETE })] : []),
        ]),
        told ? GOT_IT() : SKIP(SURE_STAY),
      ];
    }
    // What is allowed is what the card offers, or rules of the user's own (one to a line); with none to offer there is only the box.
    case "refused": {
      const offers = rulesOf(n).length > 0 && options.includes("allow");
      return [...(offers ? [button(ALLOW, "allow", { twice: true, sure: SURE_ALLOW })] : []), button(OWN_RULE, "", { own: true, twice: true, sure: SURE_OWN_RULE, always: !offers }), SKIP(SURE_KEEP_REFUSED)];
    }
    case "land-empty": case "held": return [GOT_IT()];
    default: return [];
  }
}

// ---- the card's address -------------------------------------------------------------------

/**
 * The cards that are one person's: they wait in their terminal, their work is held back, or they asked the question.
 * A waiting or a held card names them in its id; a question's asker is in the office's state (`questions`, of GET /api/state).
 */
export function needsOf(personId, needs, questions) {
  const who = str(personId), asked = Array.isArray(questions) ? questions : [];
  if (!who || !Array.isArray(needs)) return [];
  return needs.filter((n) => {
    if (!n || typeof n !== "object") return false;
    const id = str(n.id).slice(0, 400);
    if (n.kind === "waiting") return waiterOf(n).id === who;
    if (n.kind === "held") return id.split(":")[1] === who;
    if (n.kind === "question") return asked.some((q) => q && typeof q.id === "string" && `question:${q.id}` === id && q.employeeId === who);
    return false;
  });
}

const AT = "#needs/";
/** The card's address in the page: the part after the page's own. Null for an id that cannot be written in one. */
export function linkOf(id) {
  if (typeof id !== "string" || !id) return null;
  try { return AT + encodeURIComponent(id); } catch { return null; }
}
/** Whether an address means to name a card (something follows #needs/), readable or not: one that names none is said not to be found. */
export const namesCard = (hash) => { const h = str(hash).slice(0, AT.length + 1); return h.length > AT.length - (h.startsWith("#") ? 0 : 1) && (h.startsWith(AT) || h.startsWith(AT.slice(1))); };
/** The id of the card an address names, or null: not a card's address, or one that is broken. */
export function idOf(hash) {
  const h = str(hash), from = h.startsWith(AT) ? AT.length : h.startsWith(AT.slice(1)) ? AT.length - 1 : -1;
  if (from < 0 || h.length === from) return null;
  try { return decodeURIComponent(h.slice(from)); } catch { return null; }
}
