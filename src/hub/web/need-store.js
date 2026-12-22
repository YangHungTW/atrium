// What the user does on the cards of 待辦, kept apart from how they are drawn: for each card what is
// half written, which box is open, what waits for a second press, what is being sent, and why the
// office did not take it. The list is read again every few seconds and whenever something changes:
// nothing kept here is lost by that. What is half written on a card, and the box it is written in, is kept
// in sessionStorage too (as the box under a conversation keeps its own, say-store.js): a page loaded
// again, or come back to from the old page, still has the words where they were. An answer goes to POST /api/needs/answer { id, text }, putting a
// card aside to POST /api/needs/dismiss { id }: nothing else is asked of the office for a card that is
// the user's to decide. A card is never sent twice: while one press is on its way no other is taken.
// Nothing is drawn here; a test gives it a window of its own.
import { decides, MEANS_NO_GATE } from "./need-model.js";

/** How long the office is waited for (ms), and the most that is sent as an answer (characters). */
export const ANSWER_WAIT = 20_000, ANSWER_MAX = 20_000;
/** Said on a card that somebody (another tab, the front desk, the one who asked) dealt with before the press arrived. */
export const GONE = "這張卡已經在別處處理掉了";
export const NO_REASON = "要寫原因", NO_WORDS = "還沒有寫字", NO_COMMAND = "還沒有寫指令", NOT_A_COMMAND = "這樣寫辦公室會當成不要關卡。不要關卡請按「不用關卡」。";
/** Where a card's half-written words are kept in sessionStorage: this and the card's id. The value: { text, open, gate } as JSON (`gate`: a gate command half written, which is no answer and is kept apart from one). */
export const DRAFT_KEY = "atrium.need.";
/**
 * A card nothing was done on. `open`: the box that is open, { kind: "reason" | "own" | "gate", label } (the button it belongs to).
 * (`back`: it was open on a page before this one and is open again: nothing takes the reader's place for it.)
 * `note`: what to do before it can be sent. `ask`: what waits for a second press, "skip" or a button's label.
 * `sending`: the label of the button on its way. `sent`: the label of what the office took; `locked` until the list is read again.
 * `why`: why it was not taken; `stays`: it says how to write what is sent, so it stays while that is being mended. `gone`: dealt with elsewhere.
 */
export const UNTOUCHED = Object.freeze({ open: null, note: null, ask: null, sending: null, sent: null, locked: false, why: null, stays: false, gone: false });

/** Whether the office's answer says the card no longer waits (answerNeed of src/hub/needs.ts: 400, "that no longer waits for an answer"). */
export const isGone = (status, error) => status === 400 && /no longer waits for an answer|^that is no longer waiting$/.test(String(error ?? ""));
/** What the office says of rules it did not take, by its code (`why` of its answer; RuleError of src/hub/refused.ts). The old page's words (ui/needs.js refusalText). */
export const NO_RULE = "這張卡沒有可以直接放行的規則。請寫一條規則再送出，例如 Read(//Users/你/資料夾/**)。";
export const notARule = (typed) => `「${typed}」不是規則的寫法。規則要像 Read(//資料夾/**)、Bash(curl *) 或 WebSearch 這樣寫，一行一條。`;
/** Said when a plan's team has its conflicts in hand already: the card is about to change to say so. */
export const RESOLVING = "團隊已經在解這個計畫的衝突了，好了會再出現可以合併的卡。";
/**
 * What the office says when it does not land a plan, open its pull request, run its gate again or have its conflicts resolved, by how
 * it begins (answerNeed of src/hub/needs.ts; landPlan, openPr, cannotPr, rerunGate and resolvePlanConflict of src/hub/hub.ts), and the
 * same in the user's words: why, and what to do. What the office says in Chinese already (a guard's reasons, a checkout that moved)
 * and anything not here is quoted as it is.
 */
const NOT_LANDED = [
  // A pull request (mergePr, and answerNeed's own).
  [/^this plan has no open pull request/, () => "這個計畫現在沒有開著的 PR，這張卡等一下就會消失。"],
  [/^GitHub did not merge it: (.*)$/s, (m) => `GitHub 沒有合併（${m[1]}）。確認這台電腦的 gh 已經登入 GitHub，或到 GitHub 上看是什麼擋住，再按一次。`],
  [/^answer "merge" to merge the pull request/, () => "這張卡只能在 GitHub 合併，或到 GitHub 上處理。"],
  // A branch of its own (landBranch, sendBackBranch, recheckBranch, judgeBranch, resolveBranch, deleteBranch and what they share).
  [/^無法合併 .{1,300}?：與目前 checkout 衝突的檔案：(.*?)。未更動任何內容。/s, (m) => `合併不了：它和你的專案資料夾現在的內容衝突（${m[1]}）。什麼都沒有改。要先解衝突，再合併。`],
  [/^could not land .{1,300}?: it conflicts with what your checkout has now, in (.*?)\. Nothing was changed\./s, (m) => `合併不了：它和你的專案資料夾現在的內容衝突（${m[1]}）。什麼都沒有改。要先解衝突，再合併。`],
  [/^.{1,300}? has nothing to land in /s, () => "這個分支已經沒有要合併的東西了，這張卡等一下就會消失。"],
  [/^(.{1,80}?) is working on it; land it when the task has ended/s, (m) => `${m[1]} 還在這個分支上工作，等這件工作結束再合併。`],
  [/^.{1,300}? is not proven yet: (.*)\. Land it anyway, or send it back/s, (m) => `這個分支還沒通過驗證（${m[1]}）。可以按「照樣合併」，或按「退回」。`],
  [/^.{1,300}? has nothing to fix: /s, () => "這個分支的驗證沒有失敗，沒有東西要退回。"],
  [/^.{1,300}? is being checked now/s, () => "辦公室正在驗證這個分支，等它跑完。"],
  [/^.{1,300}? is with its team already \((.*?) has it\)/s, (m) => `團隊已經在處理這個分支了（${m[1] === "a team" ? "負責的團隊" : m[1]}），好了這張卡會再有按鈕。`],
  [/^its team has it: /, () => "團隊已經在處理這個分支了，好了這張卡會再有按鈕。"],
  [/^.{1,300}? does not clash with the checkout: land it instead/s, () => "這個分支現在沒有衝突了，可以直接合併。"],
  [/^(.{1,80}?) still works on .{1,300}?: it can be deleted once they have left/s, (m) => `${m[1]} 還在用這個分支，等離開辦公室後才能刪除。`],
  [/^.{1,300}? is checked out in (.{1,400}?), which has uncommitted changes: nothing was deleted/s, (m) => `這個分支還開在 ${m[1]}，裡面有沒提交的改動，所以什麼都沒有刪。`],
  [/^answer ("[^"]{1,40}", )*"[^"]{1,40}", or dismiss it$/, () => "這張卡現在不能這樣做了。等清單更新，再照卡上的按鈕按。"],
  [/^its team is resolving conflicts on this plan already|^plan ".*" is already being resolved/s, () => RESOLVING],
  [/^this plan is already landed|^no pull request: it is already landed/, () => "這個計畫已經合併了，這張卡等一下就會消失。"],
  [/^this plan is out as a pull request \((.*?)\)|^no pull request: it already is one: (.*)$/s, (m) => `這個計畫已經開成 PR 了（${m[1] ?? m[2]}），要在 GitHub 上合併。`],
  [/^(no pull request: )?the plan is [a-z_ -]{1,30}; only a finished plan/, () => "這個計畫現在不是做完的狀態，做完才能合併或開 PR。"],
  [/^this plan has no branch to (land|resolve)/, () => "這個計畫沒有分支，沒有東西可以合併。"],
  [/^(no pull request: )?the plan's branch .{1,200}? does not exist in /s, () => "計畫的分支不見了，沒有東西可以合併。請負責人把項目的成果整合進分支，再按一次。"],
  [/^(no pull request: )?the plan's branch .{1,200}? has no change that /s, () => "計畫的分支沒有你的專案資料夾還沒有的改動，沒有東西可以合併。"],
  [/^no pull request: the repository has no remote called origin/, () => "這個專案沒有設定 origin 遠端，開不了 PR。可以改按「合併」，合併進你的專案資料夾。"],
  [/^no pull request: a pull request is for a plan in one repository/, () => "這個計畫動到不只一個專案，開不了 PR。請按「合併」。"],
  [/^no pull request: the project's checkout is on no branch/, () => "你的專案資料夾現在不在任何分支上，開不了 PR。先切到要合併進去的分支，再按一次。"],
  [/^no pull request: (.*)$/s, (m) => `開不了 PR（${m[1]}）。`],
  [/^the branch is pushed, but the pull request could not be opened: (.*)$/s, (m) => `分支已經推送了，但 PR 沒有開成（${m[1]}）。確認這台電腦的 gh 已經登入 GitHub，再按一次。`],
  [/^your checkout of .{1,300}? moved on .{0,40}after the gate passed/s, () => "關卡通過之後，你的專案資料夾又有新的提交，兩邊合在一起還沒有跑過關卡。重跑關卡，通過後就能合併。"],
  [/^the gate already passed on what would land/, () => "關卡已經在要合併的版本上通過了，不用重跑，可以直接合併。"],
  [/^this plan has no failed gate to run again/, () => "這個計畫沒有要重跑的關卡。"],
  [/^the plan's branch .{1,200}? conflicts with the checkout of .{1,300}? in (.*): resolve the conflicts first/s, (m) => `計畫的分支和你的專案資料夾衝突（${m[1]}），要先解衝突。`],
  [/^plan ".*" does not clash with the checkout: land it instead/s, () => "這個計畫現在沒有衝突了，可以直接合併。"],
  [/^answer "resolve" to ask the team/, () => "這個計畫和你的專案資料夾衝突，要先按「解衝突」。"],
  [/^answer "rerun gate" to run the gate/, () => "關卡要先重跑，通過後才能合併。"],
  [/^answer "land" to merge it here/, () => "這張卡只能合併、改開 PR 或略過。"],
  [/^unknown plan /, () => "辦公室找不到這個計畫了。"],
  [/^could not land .{1,200}? in .{1,300}?: (.*)$/s, (m) => `合併沒有成功（${m[1]}）。可以再按一次。`],
  [/^landing .{1,200}? did not bring its last commit/, () => "合併之後，你的專案資料夾裡沒有它最後的提交，所以沒有記成已經合併。用 git log 看一下專案資料夾，再按一次。"],
];
/**
 * Why the office did not take it, in the user's words: by what it answered. Its own words, when it gave any, are quoted and cut.
 * `why`: the code it gave with them, when it gave one.
 */
export function whyNotTaken(status, error, why) {
  const said = String(error ?? "").slice(0, 300);
  if (why === "no-rule") return NO_RULE;
  if (why === "not-a-rule") return notARule(said.replace(/^not a tool name: /, ""));
  if (status === 401) return "這個瀏覽器還沒有登入，所以沒有送出。到舊畫面登入後再按一次。";
  if (status === 413 || /request body exceeds/.test(said)) return "太長了，辦公室沒有收下。寫短一點再送。";
  for (const [begins, say] of NOT_LANDED) { const m = begins.exec(said); if (m) return say(m); }
  return `辦公室沒有收下（${said || `回了 ${status}`}）。可以再按一次。`;
}

/** What was kept of one card, read back: its words, and its open box when that is one a card has. Anything else is nothing. */
function wasKept(value) {
  try {
    const j = JSON.parse(value), open = j?.open;
    const box = open && (open.kind === "reason" || open.kind === "own" || open.kind === "gate") && typeof open.label === "string" && open.label.length <= 40 ? Object.freeze({ kind: open.kind, label: open.label, back: true }) : null;
    return { text: typeof j?.text === "string" ? j.text : "", gate: typeof j?.gate === "string" ? j.gate : "", open: box };
  } catch { return { text: "", gate: "", open: null }; }
}

export class NeedStore {
  #win; #now = Object.freeze({}); #heard = new Set(); #drafts = new Map(); #gates = new Map();
  /** Called once the office took something (or said the card is gone): the list is to be read again. Set by whoever draws the list. */
  reread = null;
  /**
   * `win`: fetch, open and sessionStorage (the browser's window, or a test's). What a page before this one left half written is
   * taken up: the words, and the box they were in, open again. A browser that gives no storage keeps them for this page only.
   */
  constructor(win) {
    this.#win = win;
    const now = {};
    try {
      const kept = win.sessionStorage;
      for (let i = 0; i < kept.length; i++) {
        const key = kept.key(i);
        if (typeof key !== "string" || !key.startsWith(DRAFT_KEY)) continue;
        const id = key.slice(DRAFT_KEY.length), was = wasKept(kept.getItem(key));
        if (was.text) this.#drafts.set(id, was.text);
        if (was.gate) this.#gates.set(id, was.gate);
        if (was.open) now[id] = Object.freeze({ ...UNTOUCHED, open: was.open });
      }
    } catch {}
    this.#now = Object.freeze(now);
  }
  subscribe = (fn) => { this.#heard.add(fn); return () => this.#heard.delete(fn); };
  snapshot = () => this.#now;
  /** One card's state. */
  of(id) { return this.#now[id] ?? UNTOUCHED; }
  #set(id, patch) {
    const open = this.of(id).open;
    this.#now = Object.freeze({ ...this.#now, [id]: Object.freeze({ ...this.of(id), ...patch }) });
    if (this.of(id).open !== open) this.#keep(id);
    for (const fn of this.#heard) fn();
  }
  /**
   * A card's words and its open box, put where a page loaded again finds them; with neither, nothing is left there. A browser that
   * does not take them (no storage, or no room for them) leaves nothing of the card there, not words of before: they stay here.
   */
  #keep(id) {
    const text = this.#drafts.get(id) ?? "", gate = this.#gates.get(id) ?? "", open = this.#now[id]?.open ?? null, key = `${DRAFT_KEY}${id}`;
    try {
      if (text || gate || open) this.#win.sessionStorage.setItem(key, JSON.stringify({ text, open: open && { kind: open.kind, label: open.label }, ...(gate ? { gate } : {}) }));
      else this.#win.sessionStorage.removeItem(key);
    } catch { try { this.#win.sessionStorage.removeItem(key); } catch {} }
  }

  /** What is half written on a card: in its box of `kind` "gate" (a gate command), or in the one for a reason or an answer. The two are never mixed: a reason is not sent as a command. */
  draft(id, kind = null) { return (kind === "gate" ? this.#gates : this.#drafts).get(id) ?? ""; }
  /** Keeps it. Nothing is drawn again for a letter typed, except that a note asking for words goes once there are some. */
  keepDraft(id, text, kind = null) {
    const kept = kind === "gate" ? this.#gates : this.#drafts;
    if (text) kept.set(id, String(text)); else kept.delete(id);
    this.#keep(id);
    const s = this.of(id), words = !!String(text ?? "").trim(), asked = !!s.ask && s.ask !== "skip";
    // What was about to be sent is not what is written now: it is asked again. Why the last one was not taken stays while it says how to write this one.
    if (((s.note || (s.why && !s.stays)) && words) || asked) this.#set(id, { ...(words ? { note: null, ...(s.stays ? {} : { why: null }) } : {}), ...(asked ? { ask: null } : {}) });
  }
  /** The open box is closed and what waited for a second press waits no longer. What was written is kept. */
  cancel(id) { if (this.#now[id]) this.#set(id, { open: null, note: null, ask: null }); }

  /**
   * A button of a card was pressed. `need`: the card; `a`: one of actionsOf()'s. What is sent, when anything is, is returned as a
   * promise that ends once the office has answered; undefined when the press only opened a box, asked to be pressed again, or was not taken.
   */
  press(need, a) {
    const id = need.id, s = this.of(id);
    if (s.sending || s.locked || s.gone) return undefined;
    if (a.dismiss) {
      // Putting aside what is the user's to decide is asked once more: nothing is decided by it, and the card does not come back.
      if (decides(need) && s.ask !== "skip") return void this.#set(id, { ask: "skip", open: null, note: null, why: null });
      return this.#post(id, a.label, "/api/needs/dismiss", { id });
    }
    // What the office does not take of a plan to land says how the plan stands now: the list is read again, and the card is as the office has it.
    const again = need.kind === "land" || need.kind === "branch" || need.kind === "pr";
    const written = a.reason || a.own || a.gate;
    // Why the one before was not taken stays where it is while this is asked: were it taken away, what is under the pointer would move between two presses.
    if (!written && a.twice && s.ask !== a.label) return void this.#set(id, { ask: a.label, open: null, note: null });
    if (!written) return this.#post(id, a.label, "/api/needs/answer", { id, text: a.send }, again);
    const kind = a.reason ? "reason" : a.gate ? "gate" : "own", text = this.draft(id, kind).trim();
    // The first press opens the box (with what was written before, if anything); only a press with the box open sends.
    if (!a.always && s.open?.label !== a.label) return void this.#set(id, { open: { kind, label: a.label }, note: a.reason && !text ? NO_REASON : null, ask: null, why: null });
    if (!text) return void this.#set(id, { note: a.reason ? NO_REASON : a.gate ? NO_COMMAND : NO_WORDS });
    // Written as the command, these words mean no gate at all: that is its own button, asked once more.
    if (a.gate && MEANS_NO_GATE.test(text)) return void this.#set(id, { note: NOT_A_COMMAND });
    if (text.length > ANSWER_MAX) return void this.#set(id, { note: `太長了：最多 ${ANSWER_MAX.toLocaleString("en-US")} 字，現在有 ${text.length.toLocaleString("en-US")} 字。` });
    // What is written is asked once more, with the box as it is: why the one before was not taken stays beside it.
    if (a.twice && s.ask !== a.label) return void this.#set(id, { ask: a.label, note: null });
    return this.#post(id, a.label, "/api/needs/answer", { id, text: a.reason || a.gate ? `${a.send}${text}` : text });
  }

  async #post(id, label, path, body, again = false) {
    this.#set(id, { sending: label, why: null, stays: false, note: null, ask: null });
    let r;
    try {
      const signal = (this.#win.AbortSignal ?? globalThis.AbortSignal)?.timeout?.(ANSWER_WAIT);
      r = await this.#win.fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    } catch (e) {
      // No answer in time: the office may have taken it all the same, so the list is read again and nothing is sent again by itself.
      if (e?.name === "TimeoutError") { this.#set(id, { sending: null, why: `Atrium ${ANSWER_WAIT / 1000} 秒沒有回應，不確定有沒有收下。等清單更新：這張卡還在的話再按一次。` }); return void this.reread?.(); }
      return void this.#set(id, { sending: null, why: "連不到 Atrium，沒有送出。連上後再按一次。" });
    }
    if (r.ok) {
      this.#drafts.delete(id); this.#gates.delete(id);
      this.#set(id, { sending: null, sent: label, locked: true, open: null });
      this.#keep(id);
      return void this.reread?.();
    }
    const j = await r.json().catch(() => ({}));
    if (isGone(r.status, j?.error)) { this.#set(id, { sending: null, gone: true, open: null }); return void this.reread?.(); }
    this.#set(id, { sending: null, why: whyNotTaken(r.status, j?.error, j?.why), stays: j?.why === "no-rule" || j?.why === "not-a-rule" });
    if (again) this.reread?.();
  }

  /**
   * Opens a document the user is asked to look at, in a tab of its own: the office gives its address (GET /api/docs/open), which
   * also counts as having looked. The tab is opened at the press itself (a browser lets a page open one only then) and sent there after.
   */
  async openDoc(need) {
    const id = need.id, s = this.of(id), doc = need.doc ?? {};
    if (s.sending || s.locked || s.gone) return;
    const tab = this.#win.open?.("about:blank", "_blank") ?? null;
    if (!tab) return void this.#set(id, { why: "瀏覽器沒有讓這一頁開新分頁。允許這個網站開新視窗後再按一次。" });
    this.#set(id, { sending: "打開文件", why: null, note: null, ask: null });
    const fail = (why) => { try { tab.close(); } catch {} this.#set(id, { sending: null, why }); };
    let r;
    try { r = await this.#win.fetch(`/api/docs/open?root=${encodeURIComponent(doc.root ?? "")}&path=${encodeURIComponent(doc.path ?? "")}`); } catch { return fail("連不到 Atrium，文件沒有打開。連上後再按一次。"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || typeof j?.url !== "string" || !j.url.startsWith("/doc/")) return fail(r.status === 404 ? "辦公室找不到這份文件：可能被搬走或刪掉了。" : whyNotTaken(r.status, j?.error));
    tab.location = j.url;
    this.#set(id, { sending: null });
    this.reread?.();
  }

  /**
   * The list was read again; `ids`: the cards it has now. A card the office took something on can be pressed again if it is still
   * there (a stuck plan stays after its gate is run again). What was kept of a card that is gone is dropped, unless it is on its way.
   * Only a list that was read says a card is gone: whoever draws the list calls this once the office has answered, not before.
   */
  seen(ids) {
    const has = new Set(ids), next = {}, gone = [];
    let changed = false;
    for (const [id, s] of Object.entries(this.#now)) {
      if (!has.has(id) && !s.sending) { this.#drafts.delete(id); this.#gates.delete(id); gone.push(id); changed = true; continue; }
      if (s.locked) { next[id] = Object.freeze({ ...s, locked: false }); changed = true; } else next[id] = s;
    }
    for (const id of [...this.#drafts.keys(), ...this.#gates.keys()]) if (!has.has(id) && !this.#now[id]?.sending) { this.#drafts.delete(id); this.#gates.delete(id); gone.push(id); }
    if (changed) this.#now = Object.freeze(next);
    for (const id of gone) this.#keep(id);
    if (changed) for (const fn of this.#heard) fn();
  }
}

const STORES = new WeakMap();
/** The page's one store: the list is drawn in more than one place (the right column, a phone's tab) and they share what was done. */
export function storeOf(win) {
  if (!STORES.has(win)) STORES.set(win, new NeedStore(win));
  return STORES.get(win);
}
