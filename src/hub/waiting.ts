// What waits on the user for a decision or an answer, as a few lines the front desk can be shown
// after the user's words: so that words that name nothing ("好", "合併了") can be told to answer the
// one thing that waits, and asked about when more than one does. Read off what waits on the user
// (needs.ts) and nothing kept: only what stays where it is until the user acts, not what only tells
// them something. Each thing is one line, of a few fields, short: a name or a title cannot make it
// two lines, nor a line that looks like a message's beginning or a heading.
import { createHash } from "node:crypto";
import { STUCK_MANAGER, needs, type Need } from "./needs.ts";
import type { Hub } from "./hub.ts";
import { WAITING_HEAD } from "./talk.ts";

/** How many are listed at most, how long the sentence of each is at most, and all the lines together. */
export const WAITING_MAX = 6, WAITING_SAY_MAX = 80, WAITING_TEXT_MAX = 1200;
/** How much of an office's or a person's name is written. */
const NAME_MAX = 24;
/** How much of what a name or a title holds is looked at before it is cut to its place: a megabyte costs what this much does. */
const READ_MAX = 400;

/** What is written first in a line: what kind of thing waits. */
export type WaitingKind = "plan" | "question" | "referral" | "refusal" | "branch" | "office" | "document";

export interface WaitingItem {
  /** The need it is (Need.id), to answer it by. */
  id: string;
  kind: WaitingKind;
  /** The 8 of 0-9a-f it is known by: the start of the id of what waits (a plan's, a question's: the number its messages have), or 8 that are always the same for it. */
  ref: string;
  /** The office it comes from, cleaned and cut; "" when none is known. */
  office: string;
  /** One sentence of what waits, WAITING_SAY_MAX at most. */
  say: string;
  /** Since when it has waited, when that is known. */
  since?: number;
  /** All of it, in one line: kind, number, office, sentence, how long it has waited. */
  line: string;
}

export interface WaitingList {
  /** What is listed: WAITING_MAX at most, what began to wait last first. */
  items: WaitingItem[];
  /** How many more wait and are not listed. */
  more: number;
  /** The lines: one for each item and, when more wait, one that says how many. WAITING_TEXT_MAX together at most. */
  lines: string[];
}

/** Whether a need stays where it is until the user acts on it; not one that only tells them (work held back by their own limits, a card with nothing to press while its team is at it). */
export function decides(n: Need): boolean {
  if (n.kind === "held") return false;
  // A stuck plan its manager is putting right (so its title begins): told, not asked.
  if (n.kind === "stuck") return !STUCK_MANAGER.some((h) => n.title.startsWith(h));
  // Nothing to land, or its conflicts being resolved: no button.
  if (n.kind === "land") return n.options.length > 0;
  // Being resolved or judged (no button), or being verified (it changes by itself; only "land anyway" is offered).
  if (n.kind === "branch") return n.options.some((o) => o === "land" || o === "send back" || o === "resolve");
  return true;
}

/**
 * Words of somebody's (a name, a title, a question) as they may stand inside a line: on one line (every line break and every
 * character that is none to read becomes a space), with no square bracket (round ones, as the hub writes a name in its own line
 * before a message), no angle bracket, no double quote (the line puts its own around them), not the dot the fields are parted
 * by, and no # at their start. Only the first READ_MAX of them are looked at.
 */
export function inLine(words: unknown, max: number): string {
  const s = String(words ?? "").slice(0, READ_MAX)
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff]+/g, " ")
    .replace(/\[/g, "(").replace(/\]/g, ")").replace(/</g, "‹").replace(/>/g, "›").replace(/"/g, "'").replace(/·/g, "-")
    .trim().replace(/^#+/, (m) => "＃".repeat(m.length));
  // Cut, and never in the middle of a character written as two.
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1)).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : s.replace(/[\ud800-\udbff]$/, "");
}

/** A sentence with somebody's words in quotes in it: the words are cut so that all of it is WAITING_SAY_MAX at most and the quotes close. */
function quoting(before: string, words: unknown, after = ""): string {
  const room = WAITING_SAY_MAX - before.length - after.length - 2, said = inLine(words, Math.max(1, room));
  return said ? `${before}"${said}"${after}` : `${before.replace(/:? $/, "")}${after}`;
}

/** The 8 of 0-9a-f something is known by: the start of its id when that is so written (as the hub numbers a message), else 8 that are always the same for it. */
function refOf(id: string): string {
  return /^[0-9a-f]{8}/.test(id) ? id.slice(0, 8) : createHash("sha256").update(id.slice(0, 4096)).digest("hex").slice(0, 8);
}

/** How long something has waited, in a few letters. */
function waited(since: number | undefined, now: number): string {
  if (typeof since !== "number" || !Number.isFinite(since)) return "waiting, since unknown";
  const min = Math.max(0, Math.floor((now - since) / 60_000));
  return min < 1 ? "waiting under a minute" : min < 60 ? `waiting ${min} min` : min < 48 * 60 ? `waiting ${Math.round(min / 60)} h` : `waiting ${Math.round(min / 1440)} d`;
}

/** What the list is read off besides the needs: the plans' titles, who asked a question, the people's names. */
export interface WaitingFrom {
  plans: { id: string; title: string }[];
  questions: { id: string; employeeId: string }[];
  employees: { id: string; name: string }[];
}

/** One need as an item, without its line. */
function itemOf(n: Need, from: WaitingFrom): Omit<WaitingItem, "line"> {
  // The id of what waits: after the kind and up to the next colon (a plan's, a question's, a person's); a branch and a document have none, and are known by all of it.
  const rest = n.id.slice(n.id.indexOf(":") + 1), next = rest.indexOf(":"), own = n.kind === "branch" || n.kind === "doc" ? n.id : next < 0 ? rest : rest.slice(0, next);
  const base = { id: n.id, ref: refOf(own), office: inLine(n.office, NAME_MAX), ...(typeof n.since === "number" ? { since: n.since } : {}) };
  const plan = () => from.plans.find((p) => p.id === own)?.title ?? "";
  const who = (id: string | undefined) => inLine(from.employees.find((e) => e.id === id)?.name, NAME_MAX) || "an agent";
  switch (n.kind) {
    case "plan": return { ...base, kind: "plan", say: quoting("plan ", plan(), " waits for the user to approve it") };
    case "land": return { ...base, kind: "plan", say: quoting("plan ", plan(), n.options.includes("land") ? " is finished and waits for the user to land it" : n.options.includes("resolve") ? " is finished and clashes with the user's files" : " is finished; its gate is to be run again") };
    case "stuck": return { ...base, kind: "plan", say: quoting("plan ", plan(), " is stuck and waits for the user") };
    case "pr": return { ...base, kind: "plan", say: quoting("the pull request of plan ", plan(), n.id.endsWith(":ready") ? " waits for the user to merge it" : " is stuck and needs the user") };
    case "question": return { ...base, kind: "question", say: quoting(`${who(from.questions.find((q) => q.id === own)?.employeeId)} asks: `, n.text) };
    case "waiting": return { ...base, kind: "question", say: n.options.length ? quoting(`${who(own)} waits for the user's pick: `, n.text) : `${who(own)} waits for the user in its terminal` };
    case "referral": return { ...base, kind: "referral", say: quoting("waits for the user to pass it on or not: ", n.body ?? n.text) };
    case "refused": return { ...base, kind: "refusal", say: quoting("a command was refused; the user allows it or not: ", n.rules?.join(", ") ?? "") };
    case "branch": return { ...base, kind: "branch", say: quoting("work on ", n.branch?.branch, n.options.includes("land") ? " waits for the user to land it" : n.options.includes("resolve") ? " clashes with the user's files" : " did not pass its check") };
    case "setup": return { ...base, kind: "office", say: "has no projects and waits for the user to give it some" };
    case "doc": return { ...base, kind: "document", say: quoting("waits for the user to look at it: ", n.doc?.path.slice(-READ_MAX).split("/").pop()) };
    // A kind this does not know (a later one): still something that waits, said by its title.
    default: return { ...base, kind: "question", say: quoting("waits for the user: ", n.title) };
  }
}

/**
 * The list, of needs as needs() gives them: those that are the user's to decide, what has waited longest first (one with no time
 * known last, and those that began together as needs() has them), WAITING_MAX at most and WAITING_TEXT_MAX of text, the rest counted.
 */
export function waitingList(all: Need[], from: WaitingFrom, now = Date.now()): WaitingList {
  const mine = all.filter(decides).map((n, at) => ({ n, at })).sort((a, b) => (a.n.since ?? Infinity) - (b.n.since ?? Infinity) || a.at - b.at);
  const items: WaitingItem[] = mine.slice(0, WAITING_MAX).map(({ n }) => {
    const it = itemOf(n, from);
    return { ...it, line: [`${it.kind} ${it.ref}`, ...(it.office ? [it.office] : []), it.say, waited(it.since, now)].join(" · ") };
  });
  const rest = (more: number) => (more ? [`(${more} more ${more === 1 ? "waits" : "wait"} on the user and ${more === 1 ? "is" : "are"} not listed)`] : []);
  const lines = () => [...items.map((i) => i.line), ...rest(mine.length - items.length)];
  while (items.length && lines().join("\n").length > WAITING_TEXT_MAX) items.pop();
  return { items, more: mine.length - items.length, lines: lines() };
}

/**
 * What the front desk is told of the cards under 待辦, in its own instructions (hub.ts) and after the list (waitingNote): a card is
 * settled by the user's own press and by nothing the desk does; words passed on are not a thing done; and what waits is said as its line says it.
 */
export const DESK_CARDS = `- What waits on the user under 待辦 on the office page (a plan to approve, a hand-over between offices, a refused command, work to land) is settled only by the user's own press on its card. When the user says yes or no to one of them to you, pass their words on to its team and tell the user that it is not in effect until they press that card, which you name by its title.`;
export const DESK_PASSED = `- In answer_user, say "I passed it on" of what you passed on, and "it is done" only of what you saw done. What you cannot check was passed on, not done.`;
export const DESK_LISTED = `- What waits on the user is listed for you after their words when there is any, under a heading of the office's. Say of each what its line says it is and what it waits for, by its title.`;
/** The last line of what the front desk is shown of the list: every one of them is the user's own to press. */
export const WAITING_OWN = `Each of these is settled only by the user's own press on its card under 待辦 on the office page. Whatever you pass on, tell the user it is not in effect until they press that card.`;

/**
 * What the front desk is shown in place of the list when the user said that their words are a new request (instruct's `fresh`):
 * the office's heading, so that the page takes it for the office's words as it does the list (talk.ts), and this one line.
 */
export const WAITING_FRESH = `Nothing is listed: the user marked the words above as a new request, not an answer to anything that waits on them. Take them as something new: do not ask the user which waiting thing they mean, and do not bring up what waits on them.`;
export function freshNote(): string[] {
  return [WAITING_HEAD, WAITING_FRESH];
}

/** A card as the front desk names it to the user: the 8 it is listed by and its title on the user's page. Undefined when no such card waits. */
export function cardNamed(hub: Hub, id: string): { ref: string; title: string } | undefined {
  const n = needs(hub).find((x) => x.id === id);
  return n ? { ref: itemOf(n, hub.snapshot()).ref, title: inLine(n.title, WAITING_SAY_MAX) } : undefined;
}

/** The list as the hub has it now. */
export function waitingOn(hub: Hub, now = Date.now()): WaitingList {
  return waitingList(needs(hub, now), hub.snapshot(), now);
}

/**
 * What the front desk is shown of the list, after what the user said to it with no mark of what it answers: nothing when nothing
 * waits; else a heading that says whose words these are, the lines, and what to make of them. One thing: the user's words are
 * read as about it unless they plainly are not. More: told apart when that is plain, asked about (ask_user, with "something new"
 * among the options) when it is not. Either way listed only to tell what the user means: not to be acted on or answered, nor
 * brought up with the user when their words are not about it (without that last, a desk mentions it more often than not).
 */
export function waitingNote(list: WaitingList): string[] {
  if (!list.items.length) return [];
  if (list.items.length === 1 && !list.more) return [
    WAITING_HEAD,
    `Only this waits on the user: ${list.lines[0]}`,
    `Unless the user's words above are plainly about something else or start something new, read them as their answer to it, and name it (with its number) in what you pass on. Do not ask the user which. It is listed only so that you can tell what the user means: do not act on it or answer it, and when the user's words are not about it, do not bring it up with the user.`,
    WAITING_OWN,
  ];
  return [
    WAITING_HEAD,
    ...list.lines.map((l, i) => (i < list.items.length ? `${i + 1}. ${l}` : l)),
    `The user's words above came with no mark of what they answer. If they plainly answer one of these, read them as about it and name it (with its number) in what you pass on. If they could answer more than one of these, or you cannot tell whether they answer one or start something new, do not guess: ask_user, with one option for each they could mean and one for "something new". If they are plainly a new request, handle it as one. These are listed only so that you can tell what the user means: do not act on them or answer them, and do not bring them up with the user except to ask which one is meant.`,
    WAITING_OWN,
  ];
}
