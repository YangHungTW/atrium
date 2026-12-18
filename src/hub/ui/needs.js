// What waits for the user, in words every screen shares: the kind of a card, the answers it
// offers, and how long it has waited. GET /api/needs gives the cards; this only names things.

import { tr } from "./i18n.js";

/** A card's kind: its word and its chip's colour. */
export const KIND = {
  plan: ["Plan", "c-plan"], land: ["ready to land", "c-check"], question: ["Question", "c-wait"], waiting: ["Waiting for you", "c-wait"],
  stuck: ["Stuck", "c-wait"], pr: ["PR", "c-plan"], setup: ["Setup", "c-dim"], referral: ["Referral", "c-plan"], refused: ["Refused", "c-wait"], doc: ["Document", "c-plan"],
  branch: ["ready to land", "c-check"], held: ["Held", "c-wait"],
};
/** The answers a card offers, as the buttons say them. */
export const ANSWER = { seen: "Seen", allow: "Allow", approve: "Approve", reject: "Reject", land: "Land", resolve: "Resolve conflicts", judge: "Ask the team", "delete branch": "Delete branch", "land anyway": "Land anyway", "send back": "Send back", recheck: "Check again", "open pr": "Open PR", merge: "Merge", "rerun gate": "Rerun gate", "cancel plan": "Cancel plan", "leave on branch": "Leave on branch" };
/** Answers that undo or turn something down: drawn as danger. */
export const DANGER = new Set(["reject", "cancel plan", "delete branch"]);
/** Cards about someone stuck until the user answers: drawn red. */
export const URGENT = new Set(["question", "waiting", "stuck"]);

/** [word, chip class] for a card's kind. */
// A worker's branch or finished plan offers land only when clean and verified: conflicts, resolving, or rerun gate otherwise.
export const kindOf = (n) => {
  if (n.kind === "branch") {
    const [label, cls] = n.options?.includes("land") ? KIND.branch
      : n.options?.includes("send back") ? ["Not passed", "c-wait"]
      : n.options?.includes("land anyway") ? ["Being verified", "c-dim"]
      : /^(Resolving:|解衝突中：)/.test(n.title ?? "") ? ["Resolving conflicts", "c-plan"]
      : ["Conflicts", "c-wait"];
    return [tr(label), cls];
  }
  if (n.kind === "land") {
    const [label, cls] = n.options?.includes("land") ? KIND.land
      : n.options?.includes("resolve") ? ["Conflicts", "c-wait"]
      : /^(Resolving:|解衝突中：)/.test(n.title ?? "") ? ["Resolving conflicts", "c-plan"]
      : n.options?.includes("rerun gate") ? ["Rerun gate", "c-wait"]
      : KIND.land;
    return [tr(label), cls];
  }
  const [label, cls] = KIND[n.kind] ?? [n.kind, "c-dim"];
  return [tr(label), cls];
};
/** A button's word for an answer. */
export const answerLabel = (o) => tr(ANSWER[o] ?? o);
/** A card's title without the hub's "Approve plan: " / "Land plan: " in front. */
export const needTitle = (n) => String(n.title ?? "").replace(/^(Approve|Land) plan: /, "");

/** How long since `since` (ms), as m:ss, or NhMM past an hour. Ticks on the page, not on the hub. */
export function clock(since, now = Date.now()) {
  if (!since) return "";
  const s = Math.max(0, Math.floor((now - since) / 1000)), m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** Why a refused command's folder can be given no rule (the card's noRule), in a sentence. */
const NO_RULE = {
  wide: "The folder it read is too wide to open (the root, your home folder or above, or above this duty's own folder): the office proposes no rule that wide.",
  pattern: "Its path holds what a rule takes as a pattern (* ? [ ] and the like): the office cannot write a rule for that folder alone.",
  unresolved: "Its path is not written out (~, a variable, or ..): the office cannot tell which folder it read.",
};
/**
 * What a refusal's card says in sight, without unfolding its text: what "allow" opens (`rules`),
 * or that it cannot be allowed as it is, why, and what to do instead. `folders`: the folders a
 * Read rule opens for reading, the other rules as they are written.
 */
export function refusedSays(n) {
  const rules = n.rules ?? [], folders = rules.filter((r) => r.startsWith("Read(")).map((r) => r.slice(6, -4)), others = rules.filter((r) => !r.startsWith("Read("));
  const why = n.noRule ? tr(NO_RULE[n.noRule] ?? "") : rules.length ? "" : tr("No rule narrower than every shell command lets it through.");
  return { folders, others, blocked: !rules.length, short: Boolean(rules.length && n.noRule), why };
}
/** What the hub said when it did not take an answer, in the page's language: by its `why` where it gave one. */
export function refusalText(e) {
  if (e?.why === "no-rule") return tr("This one has no rule to allow as it is. Write a rule and send it, for instance Read(//Users/you/folder/**).");
  // What was typed is said as it was typed: put through tr() inside the sentence, a word the pages also use ("Retry") would come out translated.
  if (e?.why === "not-a-rule") return `「${String(e.message ?? "").replace(/^not a tool name: /, "")}」${tr("is not a rule. A rule is written like Read(//folder/**), Bash(curl *) or WebSearch, one to a line.")}`;
  return tr(String(e?.message ?? e));
}
