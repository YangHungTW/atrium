// A colleague's whole conversation, read from Claude Code's own record of it (the file
// ~/.claude/projects/<the directory it was started in>/<Employee.session>.jsonl), for a page that shows
// it without their terminal: what the user typed, what the office sent in, what they said on the way,
// and each tool they used as one line. Read only, and only Claude Code's.
//
// What leaves here is less than the record holds. Never: their thinking, the copies of what was sent to
// the model (which repeat the thinking and every tool's result), the history of files, pictures, whose
// account it is. Only when asked for by item (part()): a tool's result, the office's notes around a
// message, a long text in full. And everything that leaves has what looks like a key taken out (redact).
//
// The record only grows, and can be large (a line of 700 KB and a file of 138 MB were seen): it is read
// as a stream, once, and then only from where the last reading ended to the last whole line. A tool's
// result and the office's notes are not kept in memory, only where their line is.
//
// The format is Claude Code's own and may change with it: a line that is not understood is left out and
// counted (`skipped`), never a reason to read nothing.
import { createReadStream, lstatSync, openSync, readSync, closeSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { claudeRecord } from "../adapters/launch.ts";

/** Who a message is from when it is not a colleague by name: as the hub's line before it says ("the user", "the manager", "a routine", "the office"). */
export type Sender = "user" | "manager" | "routine" | "office";
export type OfficeKind = "task" | "meeting" | "results" | "report" | "question" | "message" | "answer" | "request" | "reply" | "continue" | "other";
/** One thing in the conversation. `id`: the record's line (its uuid) and the part of it, the same at every reading. `at`: when, in ms. */
export type Item =
  /** What the user typed to them. `textMore`: how many characters of it were left out (part(…, "text") has them). */
  | { id: string; at: number; kind: "you"; text: string; textMore?: number }
  /**
   * What the office sent in: work, a meeting, a report, a question, a colleague's message, an answer. `noteChars`: how long the office's notes around it are (part(…, "note")).
   * `head`: of an answer, how many characters of `text` (and of its part "text") are the hub's line before the answer's own words. Counted
   * from the length the hub gave for the question; of a hub from before it did, found by how that line ends.
   * `ref`: the message's number, and `sender`: who it is from when that is no colleague by name, both as the hub wrote them in the line before it (a hub from before that line wrote neither).
   */
  | { id: string; at: number; kind: "office"; what: OfficeKind; title?: string; fromName?: string; ref?: string; sender?: Sender; text: string; textMore?: number; head?: number; noteChars: number }
  /** What they said. */
  | { id: string; at: number; kind: "said"; text: string; textMore?: number }
  /**
   * A tool they used: its name, one line of what it was given, how it went, and how long its result is (part(…, "result")).
   * Of the office's own tools that hand words to someone (SENDS), also what was handed: `to` whom (a name, as given), its `title`,
   * its words in `text` (`textMore`, part(…, "text")), and what the office answered: `ref`, the number it gave the message, and
   * `taken`, true with a number and false when it answered without one (it did not take it). No `taken`: not known (it has not
   * answered, the tool itself failed, or it is of a hub from before the numbers).
   */
  | { id: string; at: number; kind: "tool"; name: string; line: string; state: "running" | "ok" | "error"; resultChars: number; to?: string; title?: string; text?: string; textMore?: number; ref?: string; taken?: boolean; asked?: "user" | "manager" }
  /** Here the conversation was made shorter (compacted): what came before is a summary to them. */
  | { id: string; at: number; kind: "compact" }
  /** The model could not be reached, or refused. */
  | { id: string; at: number; kind: "error"; text: string };

export interface Talk {
  /** "none": there is no record to read, and `why`. */
  source: "claude" | "none";
  why?: "platform" | "no-session" | "no-file" | "unreadable";
  /** Where this reading ended (the conversation and a place in its record): given back as `after`, the next reading has only what is new. */
  cursor: string;
  /** `after` did not fit (another conversation, a record that got shorter, too much since): `items` is everything again. */
  reset: boolean;
  /** There is more before the first item than is given. */
  more: boolean;
  /** With `more`: where the first item given is in the record. Given back to older(), it has the page before that item. */
  before?: string;
  /** Lines of the record that were not understood, and left out. */
  skipped: number;
  /** Oldest first. With `after`: what is new since, and what changed since (a tool whose result came: the same id again). */
  items: Item[];
}
/** The page before a place in the conversation (older()), oldest first. `more` and `before`: as a Talk's, of this page's first item. */
export interface Older { items: Item[]; more: boolean; before?: string }
export type PartKind = "text" | "note" | "result";
/** Who is read: what the hub knows of an employee. `cwd`: where their agent was started (their worktree, else their folder). */
export interface Whose { id: string; platform: string; session?: string; cwd: string }

export const TEXT_MAX = 4000, LINE_MAX = 160, ITEMS_MAX = 200, PART_MAX = 100_000, KEEP = 500;
/**
 * Reading a page before a place (older()): how much of the record before it is read at first (four times as much each time it
 * held too little), how far after it a tool's result is still looked for, and of how many items given so the place in the record
 * is remembered (for part()).
 */
const BACK = 1 << 20, AHEAD = 2 << 20, OLD_MAX = 4000;
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICTURE = "［圖片］", HIDDEN = "［已遮蔽］";

// ---- what looks like a key ----
// Every rule here is looked for in texts of a megabyte with no space in them (a tool's result: base64, a minified file), in
// the hub's one thread: none may try a stretch again from each place in it. So nothing unbounded stands before what a rule
// must find first, and what may follow a name is counted (a rule that took a second for 40,000 letters held the whole hub).
const SECRET_WORD = String.raw`(?:api[_-]?key|apikey|secret|token|passwd|password|private[_-]?key|access[_-]?key)`;
/** A name that says its value is one, from the word that says so on (what stands before the word is left as it is). */
const SECRET_NAME = String.raw`${SECRET_WORD}[\w.-]{0,60}`;
const KEYS: [RegExp, string | ((...m: string[]) => string)][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, HIDDEN],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, HIDDEN],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, HIDDEN],
  [/\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g, HIDDEN],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, HIDDEN],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, HIDDEN],
  [/(?<![\w-])eyJ[\w-]{8,4000}\.[\w-]{8,}(?:\.[\w-]*)?/g, HIDDEN],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{12,}/gi, (_m, how) => `${how} ${HIDDEN}`],
  // A value named as one: KEY=…, "token": "…", --password …. Not a word that only says where one is (a path, a name of a variable).
  [new RegExp(String.raw`(${SECRET_NAME}["']?\s{0,8}[:=]\s{0,8})(["']?)([^\s"',;&]{6,})`, "gi"), (m, name, quote, value) => (/^(?:\$|process\.env|os\.environ|true|false|null|none|undefined)/i.test(value) || /^[./~]/.test(value) ? m : `${name}${quote}${HIDDEN}`)],
  [new RegExp(String.raw`((?<![\w.-])--?[\w.-]{0,60}?${SECRET_NAME}[ =])([^\s"']{6,})`, "gi"), (_m, name) => `${name}${HIDDEN}`],
];
/**
 * `text` with what looks like a key taken out: the shapes the well-known ones have, and a value given
 * to a name that says it is one. As well as it can and no promise: a password with no shape is not
 * seen. A long path and a commit's id are left as they are.
 */
export function redact(text: string): string {
  let out = text;
  for (const [shape, to] of KEYS) out = out.replace(shape, to as any);
  return out;
}

// ---- what the office sent in ----
/** The four ways the office's notes begin, one a role (hub.ts #briefing). */
const NOTE_HEAD = /^You are [^\n]{1,80}?(?:, the front desk of Atrium|\. You hold the post "|, the lead of the team for the project |, the manager of |, an engineer in the Atrium office)/;
/** The headings the hub puts over what it sends in: the first one in a message says what it is. */
const HEADING = /^# (Task|Meeting results|Meeting|Report from|Question from|Request from the user|Instruction from the user|Request from|Reply from|Answer from|Replying to|Routine|Handover|Briefing|Review before it is landed|Plan rejected by the user|Not passed on|The user on the stuck plan|The user on the document|Yours|Go on)\b[ :]*([^\n]*)$/m;
/**
 * How the office's notes after a message begin, as the hub writes them (hub.ts #composePrompt and #briefing, connect.ts briefing):
 * the rules a worker's task ends with, the two paragraphs on the connections its office has, and the language the user reads.
 */
const RULES_OPEN = "Deleting files: what this task made", REACH_OPEN = "Connections (the user's own accounts and services, reached through the office): ";
// (The second of the connections' paragraphs began another way from 2026-12-09 to 12-12, and only an office with a remote service had it: records of then are read too.)
const REACH_MORE_OPEN = ["What a connection answers (and what a remote service says of its tools) comes between ", "What a remote service says (its answers, its tools' descriptions) comes between "], LANGUAGE_OPEN = ["Language: the user reads ", "Language: write everything the user reads "];
/**
 * Where the office's notes take up again after the message: only what the office itself put there. They are the message's last
 * paragraphs, each once and in the office's order (a worker's rules, the connections, the language), each begun as the office
 * begins it; nobody but a worker gets the rules. So a line of the sender's own that begins "Language: ", "Connections (" or
 * "Deleting files: " is their words, wherever it stands: also right before the office's notes, also last when the office added
 * none. -1: the office added nothing. Looked for from the end, a paragraph at a time and no more than four: the length of what
 * stands before them costs nothing.
 */
function tailAt(after: string, worker: boolean): number {
  let at = after.trimEnd().length, cut = -1;
  // The last paragraph before `at` when it begins as one of `opens` and an empty line stands before it: taken off.
  const off = (...opens: string[]) => {
    const from = after.lastIndexOf("\n\n", at - 1);
    if (from < 0 || !opens.some((o) => after.startsWith(o, from + 2))) return false;
    at = cut = from;
    return true;
  };
  off(...LANGUAGE_OPEN);
  off(...REACH_MORE_OPEN);
  off(REACH_OPEN);
  if (worker) off(RULES_OPEN);
  return cut;
}
/** Whether what was sent in is a worker's (the notes before it begin so): only a worker's message has the rules after it. */
const WORKER_NOTES = /^You are [^\n]{1,80}?, an engineer in the Atrium office/;
const KIND: Record<string, OfficeKind> = { "Task": "task", "Meeting": "meeting", "Meeting results": "results", "Report from": "report", "Question from": "question", "Request from the user": "request", "Instruction from the user": "request", "Request from": "request", "Replying to": "request", "Reply from": "reply", "Answer from": "answer", "Go on": "continue" };
/** A name as the hub writes it after "from": up to the platform in brackets or the colon. */
const nameIn = (rest: string) => /^([^(:\n]{1,80}?)\s*(?:\(|:|$)/.exec(rest)?.[1]?.trim() || undefined;

/**
 * The line the hub puts right before a message, alone on its line: which message it is (8 hex digits of its id) and from whom
 * (a colleague's name, or one of SENDERS). What follows it is the message: a heading, an answer, or words with no heading.
 * Looked for from the start of a line only, and everything in it is counted: nothing is tried again along a long line.
 * After the number, in round brackets, how many characters at the message's end the office added to it (what waits on the user,
 * after what the user said to the front desk: hub.ts #waitingNote): written before the sender, where no name can stand.
 */
const MARK = /^\[Atrium message ([0-9a-f]{8})(?: \((\d{1,5}) characters added by the office\))? from ([^\]\n\r\u2028\u2029]{1,80})\]$/;
/**
 * The heading over what the office adds after the user's words to the front desk: what waits on the user now (hub.ts writes it
 * from here, so the two cannot differ).
 */
export const WAITING_HEAD = "# Waiting on the user now (added by the office; not the user's words)";
/**
 * The hub's own line in what was sent in, and where: the one at the very start (an answer's), else the first line after an empty
 * one, when no message has begun before it. The hub puts its line there, after the office's notes and right before the message,
 * and lets no line of the notes look like it, nor like the line a message begins with (hub.ts notesOf). So a line like it elsewhere is somebody's words and says nothing:
 * inside the notes (a name that held a line break, in a record from before names were cleaned), or further down in a message,
 * also one of a hub from before the line (its heading, or "Message from your colleague", comes first: nothing after it is looked at).
 */
/** Whether a line is one a message begins with: a heading the hub puts over what it sends, or how a colleague's message with no heading opens. */
export function beginsMessage(line: string): boolean {
  return line.startsWith("Message from your colleague ") || (line.startsWith("# ") && HEADING.exec(line)?.index === 0);
}
function markIn(said: string): { index: number; 0: string; 1: string; 2: string; added?: number } | undefined {
  for (let at = 0, before = ""; at <= said.length;) {
    const end = said.indexOf("\n", at), stop = end < 0 ? said.length : end;
    // Only a line short enough to be the hub's is read at all: a long one costs nothing.
    if (at === 0 || before === "") {
      // Only a line short enough to be the hub's is matched: a long one costs nothing.
      const m = stop - at <= 200 && said.startsWith("[Atrium message ", at) ? MARK.exec(said.slice(at, stop)) : null;
      if (m) return { index: at, 0: m[0], 1: m[1], 2: m[3], ...(m[2] ? { added: Number(m[2]) } : {}) };
      if (at > 0 && (said.startsWith("Message from your colleague ", at) || said.startsWith("# ", at)) && beginsMessage(said.slice(at, stop))) return undefined;
    }
    if (end < 0) break;
    before = stop - at <= 1 ? said.slice(at, stop) : "x";
    at = end + 1;
  }
  return undefined;
}
const SENDERS: Record<string, Sender> = { "the user": "user", "the manager": "manager", "a routine": "routine", "the office": "office" };
/** How a colleague's message begins when it has no heading over it (what a lead, the front desk and a post's holder get): who, and on what they run. */
const COLLEAGUE = /^Message from your colleague ([^\n(:]{1,80}?) \([^\n()]{1,40}\):\n/;
/** The same, found in a message of a hub from before the line: where the office's notes end with an empty line. */
const COLLEAGUE_AFTER_NOTES = /\n\nMessage from your colleague [^\n(:]{1,80}? \([^\n()]{1,40}\):\n/;
/**
 * How a colleague's message with no heading opens, and how long that line is. `known`: the name the hub's line gave, which is
 * taken whole when the opening is of that name (a name may hold a round bracket or a colon, where the name is else cut).
 */
function opening(after: string, known?: string): { name: string; length: number } | undefined {
  const own = known ? `Message from your colleague ${known} (` : "";
  if (own && after.startsWith(own)) {
    const end = after.indexOf("\n", own.length);
    if (end > 0 && end - own.length <= 42 && /^[^\n()]{1,40}\):$/.test(after.slice(own.length, end))) return { name: known!, length: end + 1 };
  }
  const m = COLLEAGUE.exec(after);
  return m ? { name: m[1].trim(), length: m[0].length } : undefined;
}
const ANSWER = /^Answer from the ([^\n"]{1,40}?) to your question "/;
/**
 * After the sender in the hub's line before an answer to a question: how long the question quoted in the answer's first line is
 * (hub.ts #markOf writes it, from the question as it was asked). Only after one of the two an answer is from, and all of it read.
 */
const QUOTED = /^the (?:user|manager); question of (\d{1,9}) characters$/;
const quotedOf = (from: string) => { const m = from.length <= 60 ? QUOTED.exec(from) : null; return m ? { quoted: Number(m[1]) } : {}; };
/**
 * How much of an answer, as an item carries it, is the line the hub puts before the answer's own words (who answered, and the
 * question in quotes: it begins "Answer from the … to your question" and ends `":`): `head`, so that a card can leave it out. Of a hub that numbers its messages only, and
 * counted in the text as it is given (keys out, cut). Where the question ends is counted from its length, when the hub's line
 * gave it (`quoted`): what the question or the answer holds changes nothing then, and a length that does not end on `":` and a
 * line break gives no head (all of it is shown). Without one (a hub from before the length) it is where `":` and a line break
 * first come: a question that holds them itself is cut there, as it was.
 */
function headOf(o: FromOffice, text: string): { head?: number } {
  // Only an answer to a question, which begins with that line: another office's answer ("# Answer from …") has a heading, taken off already.
  // (That one comes with the office's notes around it; an answer to a question comes alone.)
  const line = o.what === "answer" && o.ref && o.note === "" ? ANSWER.exec(text) : null;
  if (!line) return {};
  if (o.quoted !== undefined) {
    const raw = ANSWER.exec(o.text), end = raw ? raw[0].length + o.quoted : -1;
    if (end < 0 || !o.text.startsWith('":\n', end)) return {};
    // Counted in the words as written, given in the words as shown: the same line with its keys out, when that is still how the shown text begins.
    const shown = redact(o.text.slice(0, end + 3));
    return text.startsWith(shown) || shown.startsWith(text) ? { head: shown.length } : {};
  }
  const at = text.indexOf('":\n', line[0].length);
  return at < 0 ? {} : { head: at + 3 };
}
/**
 * What the hub answers ask_manager with (hub.ts askManager writes them from here, so the two cannot differ): the question went to
 * the user (the office has no lead, or theirs is gone), or to the lead, by name. The number follows, as after every message taken.
 */
const ASKED_REST = "you will receive the answer as a new message. Finish your reply and stop.";
export const ASKED_USER = `The user has been asked; ${ASKED_REST}`;
const ASKED_MANAGER = ` (the manager) has been asked; ${ASKED_REST}`;
export const askedManager = (name: string) => `${name}${ASKED_MANAGER}`;
/**
 * Whom a question asked with ask_manager went to, by what the office answered the tool: all of the answer is one of the two, to
 * the letter, before its number. Anything else (a refusal, a hub that words it otherwise) says nothing. Nothing is searched along it.
 */
function askedOf(result: string): { asked: "user" } | { asked: "manager"; to: string } | undefined {
  const said = result.trimEnd().slice(0, -" (message 00000000)".length);
  if (said === ASKED_USER) return { asked: "user" };
  const name = said.length - ASKED_MANAGER.length;
  if (name < 1 || name > 80 || !said.endsWith(ASKED_MANAGER)) return undefined;
  const who = said.slice(0, name);
  return /[\n\r\u2028\u2029]/.test(who) || who.trim() !== who ? undefined : { asked: "manager", to: redact(who) };
}

/** `quoted`: of an answer to a question, how long the question in its first line is, when the hub's line before it said (quotedOf). */
export interface FromOffice { what: OfficeKind; title?: string; fromName?: string; ref?: string; sender?: Sender; text: string; note: string; quoted?: number }
/**
 * What the office sent in, told from what the user typed: both are "user messages" in the record,
 * and only the words tell them apart. `text`: a user message as recorded. Undefined: the user's own.
 */
export function fromOffice(text: string): FromOffice | undefined {
  // Pasted in, it is wrapped; so is what the user said from the page, which is why the wrapping says nothing.
  const said = text.replace(/^\s*<pasted_content[^>]*>\n?/, "").replace(/\n?<\/pasted_content[^>]*>\s*$/, "");
  // An answer comes alone, with no notes around it; from a hub that marks its messages, with the line before it.
  const first = markIn(said), marked = first?.index === 0 ? said.slice(first[0].length + 1) : said;
  const answer = ANSWER.exec(marked);
  if (answer) return { what: "answer", fromName: answer[1], ...(marked === said ? {} : { ref: first![1], ...quotedOf(first![2]) }), text: marked, note: "" };
  if (/^# Go on\n/.test(said)) return { what: "continue", text: said.slice(8).trim(), note: "" };
  // Without the office's notes before it, it is the user's own: a line of theirs that looks like the hub's too.
  if (!NOTE_HEAD.test(said)) return undefined;
  const worker = WORKER_NOTES.test(said);
  const parts = (head: string, after: string, added?: number) => {
    const notes = tailAt(after, worker), tail = notes < 0 ? null : { index: notes }, all = (tail ? after.slice(0, tail.index) : after).trim();
    // What the office added at the message's end is of its notes, not of the message: as many characters as the hub's line said,
    // when they are there as the office writes them (after an empty line, under its heading). Anything else is the message's own.
    const cut = added && added > WAITING_HEAD.length && all.length >= added + 2 && all.startsWith(`\n\n${WAITING_HEAD}\n`, all.length - added - 2) ? all.length - added : -1;
    return { body: cut < 0 ? all : all.slice(0, cut).trim(), note: [head.trim(), cut < 0 ? "" : all.slice(cut), tail ? after.slice(tail.index).trim() : ""].filter(Boolean).join("\n\n") };
  };
  if (first) {
    // The message begins right after the line, whatever it begins with: a heading there is its own, one further down is of its words.
    const from = first[2].trim(), who = SENDERS[from] ? { ref: first[1], sender: SENDERS[from] } : { ref: first[1], fromName: from };
    // A colleague's name is known from the line, so it is read whole where the message names them too.
    const known = SENDERS[from] ? undefined : from;
    const head = said.slice(0, first.index), after = said.slice(first.index + first[0].length).replace(/^\n/, "");
    const h = HEADING.exec(after) ?? UNKNOWN_HEADING.exec(after);
    if (h?.index === 0) return { ...who, ...headed(h, parts(head, after.slice(h[0].length).replace(/^\n/, ""), first.added), known) };
    const colleague = opening(after, known), { body, note } = parts(head, colleague ? after.slice(colleague.length) : after, first.added);
    return colleague ? { what: "message", ...who, fromName: colleague.name, text: body, note } : { what: "other", ...who, text: body, note };
  }
  // A heading this does not know (the hub's of another version) is still where the message begins: one written as the hub
  // writes its own (English words, the first with a capital), not any line with a # (the notes hold the user's own texts too).
  const h = HEADING.exec(said) ?? UNKNOWN_HEADING.exec(said);
  // No heading before it: a colleague's message to a lead, the front desk or a post's holder begins with who it is from
  // (a heading further down is of the colleague's words, and says nothing of whose the message is).
  const colleague = COLLEAGUE_AFTER_NOTES.exec(said);
  if (h && !(colleague && colleague.index < h.index)) return headed(h, parts(said.slice(0, h.index), said.slice(h.index + h[0].length).replace(/^\n/, "")));
  if (!colleague) return { what: "other", text: "", note: said };
  const { body, note } = parts(said.slice(0, colleague.index), said.slice(colleague.index + 2));
  return { what: "message", fromName: COLLEAGUE.exec(body)![1].trim(), text: body.replace(COLLEAGUE, ""), note };
}
const UNKNOWN_HEADING = /^# ()([A-Z][a-z]+(?: [a-z]+){0,5}(?:(?::| \(| from )[^\n]{0,120})?)$/m;
/** A message by its heading (`h`: HEADING's or UNKNOWN_HEADING's match), with its words and the notes around it. `known`: its sender's name by the hub's line, read whole when the heading names them. */
function headed(h: RegExpExecArray, { body, note }: { body: string; note: string }, known?: string): FromOffice {
  const what = KIND[h[1]] ?? "other", rest = h[2].trim(), name = [h[1], rest].filter(Boolean).join(h[1] && rest ? ": " : "");
  // A worker's message from a colleague is a task by its heading: "# Task: Message from Mio".
  const colleague = what === "task" ? /^Message from (.{1,80})$/.exec(rest) : null;
  if (colleague) return { what: "message", fromName: colleague[1].trim(), text: body.replace(/^Message from your colleague [^\n]*:\n/, ""), note };
  const named = ["report", "question", "reply", "answer"].includes(what) || h[1] === "Request from";
  return { what, ...(what === "other" ? { title: name } : !named && rest ? { title: rest } : {}), ...(named ? { fromName: known && rest.startsWith(known) && /^(?: \(|:|$)/.test(rest.slice(known.length)) ? known : nameIn(rest) } : {}), text: h[1] === "Replying to" ? `${h[0]}\n${body}` : body, note };
}

// ---- the record's lines ----
/** What a tool's result (or a message) says, as text: its text parts, a picture named and not sent. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b: any) => (b?.type === "text" && typeof b.text === "string" ? b.text : b?.type === "image" ? PICTURE : "")).filter(Boolean).join("\n");
}
/** One line for what a tool was given: its command, its file, whom it is for; else the first thing it was given that is words. */
function lineOf(input: unknown): string {
  const i = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const first = ["command", "file_path", "path", "pattern", "url", "query", "to", "title", "name", "question", "summary", "description", "prompt"].map((k) => i[k]).find((v) => typeof v === "string" && v.trim())
    ?? Object.values(i).find((v) => typeof v === "string" && v.trim()) ?? "";
  const line = redact(String(first).trim().split("\n")[0]);
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
}
/** How the office's own tools are named in the record: the MCP server "office". Another server's tool of the same name is not one. */
const OFFICE_TOOL = "mcp__office__";
/**
 * The office's tools that hand words to someone, and where each has them, by the name of what it is given (never by the order):
 * `to` whom it is for, `title`, and the words themselves. A plan's words are its items, a line each.
 */
const SENDS: Record<string, { to?: string; title?: string; text: string }> = {
  send_message: { to: "to", text: "text" }, assign_task: { to: "to", title: "title", text: "body" }, ask_office: { to: "office", text: "request" },
  give_to_team: { to: "project", text: "request" }, give_to_post: { to: "post", text: "request" }, ask_manager: { text: "question" }, ask_user: { text: "question" },
  answer_user: { text: "text" }, report_done: { text: "summary" }, propose: { text: "text" }, hand_over: { text: "notes" }, convene_meeting: { title: "topic", text: "brief" },
  submit_plan: { title: "title", text: "items" }, answer_question: { text: "text" }, reply_office: { text: "text" },
};
const sendOf = (name: unknown) => (typeof name === "string" && name.startsWith(OFFICE_TOOL) && Object.hasOwn(SENDS, name.slice(OFFICE_TOOL.length)) ? SENDS[name.slice(OFFICE_TOOL.length)] : undefined);
/** What such a tool was given, as words: whom it is for, its title, and all of what it says (not yet cut, keys still in). */
function sentOf(name: unknown, input: unknown): { to?: string; title?: string; text: string } | undefined {
  const how = sendOf(name);
  if (!how) return undefined;
  const i = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const word = (k?: string) => (k && typeof i[k] === "string" && (i[k] as string).trim() ? (i[k] as string).trim() : undefined);
  const items = how.text === "items" && Array.isArray(i.items) ? i.items.filter((x) => x && typeof x === "object").map((x: any) => `- ${typeof x.title === "string" ? x.title.trim().split("\n")[0] : ""}${typeof x.to === "string" && x.to.trim() ? ` (${x.to.trim().split("\n")[0]})` : ""}`).join("\n") : undefined;
  return { to: word(how.to), title: word(how.title), text: (how.text === "items" ? items : word(how.text)) ?? "" };
}
/** The number the office gave a message, as it ends its answer to the tool that sent it: "(message 0a1b2c3d)". Only the answer's end is looked at. */
const refOf = (result: string) => /\(message ([0-9a-f]{8})\)$/.exec(result.slice(-40).trimEnd())?.[1];
/** `text` as an item carries it: keys out, and no longer than TEXT_MAX with how much more there is. */
function cut(text: string): { text: string; textMore?: number } {
  const all = redact(text.trim());
  return all.length > TEXT_MAX ? { text: all.slice(0, TEXT_MAX), textMore: all.length - TEXT_MAX } : { text: all };
}
/** What an item carries of what a tool handed to someone: whom it is for and its title as one line each, its words cut. Nothing for another tool. */
function handed(name: unknown, input: unknown): object {
  const sent = sentOf(name, input);
  if (!sent) return {};
  const one = (v?: string) => { const l = redact(v!.split("\n")[0]); return l.length > LINE_MAX ? `${l.slice(0, LINE_MAX - 1)}…` : l; };
  return { ...(sent.to ? { to: one(sent.to) } : {}), ...(sent.title ? { title: one(sent.title) } : {}), ...cut(sent.text) };
}
/** The kinds of line that are no part of the conversation: jumped over without a look inside. Another kind is not understood (skipped). */
const NOT_TALK = new Set(["mode", "permission-mode", "session-owner", "atis-latch", "api-request-route", "api-request-shape", "api-request-blob", "api-request", "file-history-snapshot", "file-history-delta", "attachment", "data-flow-records", "last-prompt", "ai-title", "call-started", "tools-used", "derived-from", "queue-operation", "summary", "custom-title", "tag", "progress", "bridge-session", "pr-link", "cost-state", "data-flow-incomplete", "agent-name"]);
/** The user's own commands to Claude Code in the terminal and what it printed for them, and what Claude Code tells the agent itself: no part of the conversation. */
const LOCAL = /^\s*(?:<command-name>|<command-message>|<local-command-|<bash-input>|<bash-stdout>|<bash-stderr>|<task-notification>|<system-reminder>|Caveat: The messages below were generated by the user while running local commands)/;

/** Where a line of the record is: its first byte and how many it has. */
type Where = [start: number, bytes: number];
interface Kept { item: Item; /** The place in the record after the line that made it, or last changed it. */ rev: number; line: Where; /** Of a tool: the line its result is in, and the result's id there. */ result?: Where; use?: string }
interface Reading {
  session: string; path: string; offset: number; kept: Kept[]; dropped: number; skipped: number; uses: Map<string, Kept>;
  /**
   * The hub this conversation is with numbers its messages: one came in with the hub's line before it, or a tool that sent one was
   * answered with a number. From then on an answer without a number says the office did not take it; before, it says nothing (a hub
   * from before the numbers answered every message so).
   */
  numbers?: boolean;
  /** The place in the record after the line that said so (`numbers`): a page of before it is read as of a hub without numbers. */
  numbersAt?: number;
  /** Where the items given by older() are in the record, by id: the last OLD_MAX of them, for part(). */
  old: Map<string, Kept>;
}

/** What one line of the record adds to a reading. */
function take(r: Reading, line: string, where: Where): void {
  const end = where[0] + where[1] + 1;
  if (!line.trim()) return;
  // The kind of most lines is the first thing in them: what is no part of the conversation is not opened (it is most of the file).
  const lead = /^\{"type":"([^"]*)"/.exec(line);
  if (lead && lead[1] !== "user" && lead[1] !== "assistant" && lead[1] !== "system") { if (!NOT_TALK.has(lead[1])) r.skipped++; return; }
  let m: any;
  try { m = JSON.parse(line); } catch { r.skipped++; return; }
  if (!m || typeof m !== "object" || typeof m.type !== "string") { r.skipped++; return; }
  if (m.type !== "user" && m.type !== "assistant") { if (m.type !== "system" && !NOT_TALK.has(m.type)) r.skipped++; return; }
  // A sub-agent's own lines and what Claude Code says to itself are not the conversation.
  if (m.isSidechain || m.isMeta) return;
  const uuid = typeof m.uuid === "string" && m.uuid ? m.uuid : "", at = Date.parse(m.timestamp ?? "") || 0, content = m.message?.content;
  if (!uuid || (typeof content !== "string" && !Array.isArray(content))) { r.skipped++; return; }
  const add = (n: number, item: object, more: Partial<Kept> = {}) => { const k = { item: { id: `${uuid}.${n}`, at, ...item } as Item, rev: end, line: where, ...more }; r.kept.push(k); return k; };
  if (m.type === "user") {
    if (m.isCompactSummary) return void add(0, { kind: "compact" });
    let strange = false;
    for (const b of Array.isArray(content) ? content : []) {
      if (b?.type !== "tool_result") { if (b?.type !== "text" && b?.type !== "image") strange = true; continue; }
      const k = r.uses.get(String(b.tool_use_id));
      if (!k || k.item.kind !== "tool") continue; // its tool is from before what is kept
      const result = textOf(b.content), ref = sendOf(k.item.name) && !b.is_error ? refOf(result) : undefined;
      if (ref) r.numbers = true;
      Object.assign(k.item, { state: b.is_error ? "error" : "ok", resultChars: result.length }, ref ? { ref, taken: true } : sendOf(k.item.name) && !b.is_error && r.numbers ? { taken: false } : {},
        ref && k.item.name === `${OFFICE_TOOL}ask_manager` ? askedOf(result) ?? {} : {});
      k.rev = end; k.result = where;
      r.uses.delete(String(b.tool_use_id));
    }
    if (strange) r.skipped++;
    const said = textOf(Array.isArray(content) ? content.filter((b: any) => b?.type !== "tool_result") : content);
    if (!said.trim() || LOCAL.test(said)) return;
    const office = fromOffice(said);
    if (!office) return void add(0, { kind: "you", ...cut(said) });
    if (office.ref) r.numbers = true;
    const shown = cut(office.text);
    return void add(0, { kind: "office", what: office.what, ...(office.title ? { title: redact(office.title).slice(0, LINE_MAX) } : {}), ...(office.fromName ? { fromName: redact(office.fromName) } : {}), ...(office.ref ? { ref: office.ref } : {}), ...(office.sender ? { sender: office.sender } : {}), ...shown, ...headOf(office, shown.text), noteChars: office.note.length });
  }
  if (m.isApiErrorMessage) return void add(0, { kind: "error", ...cut(textOf(content)) });
  let strange = false;
  (Array.isArray(content) ? content : [{ type: "text", text: content }]).forEach((b: any, n: number) => {
    if (b?.type === "text" && typeof b.text === "string") { if (b.text.trim()) add(n, { kind: "said", ...cut(b.text) }); }
    else if (b?.type === "tool_use" && typeof b.id === "string") r.uses.set(b.id, add(n, { kind: "tool", name: String(b.name ?? ""), line: lineOf(b.input), state: "running", resultChars: 0, ...handed(b.name, b.input) }, { use: b.id }));
    else if (b?.type !== "thinking" && b?.type !== "redacted_thinking") strange = true; // thinking is never sent
  });
  if (strange) r.skipped++;
}

/**
 * The record's whole lines from the byte `from` on, as a stream, a megabyte at a time (between two the hub does its other work):
 * `each` is given a line and where it starts, and answers false to stop. A line cut off at the end is not given.
 */
async function lines(path: string, from: number, each: (line: Buffer, start: number) => boolean | void): Promise<void> {
  let rest: Buffer[] = [], held = 0, start = from;
  for await (const chunk of createReadStream(path, { start: from, highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    let at = 0;
    for (let nl = chunk.indexOf(10, at); nl >= 0; nl = chunk.indexOf(10, at)) {
      const piece = chunk.subarray(at, nl), line = held ? Buffer.concat([...rest, piece], held + piece.length) : piece;
      rest = []; held = 0; at = nl + 1;
      const began = start;
      start += line.length + 1;
      if (each(line, began) === false) return;
    }
    if (at < chunk.length) { rest.push(chunk.subarray(at)); held += chunk.length - at; }
  }
}

/** Reads the record from `r.offset` to its last whole line: a line cut off at the end waits for the next reading. */
async function readOn(r: Reading): Promise<void> {
  await lines(r.path, r.offset, (line, start) => {
    const had = r.numbers;
    take(r, line.toString("utf8"), [start, line.length]);
    r.offset = start + line.length + 1;
    if (r.numbers && !had) r.numbersAt = r.offset;
  });
  // Only so many are kept: the oldest go (the page is told there is more before).
  if (r.kept.length > KEEP) { const gone = r.kept.splice(0, r.kept.length - KEEP); r.dropped += gone.length; for (const k of gone) if (k.use) r.uses.delete(k.use); }
}

/** The block of its line an item was made of: the number its id ends with. */
const blockOf = (id: string) => Number(id.slice(id.lastIndexOf(".") + 1));
/** An item's place in the record, as `before` carries it: the conversation, where the item's line starts, and its block there. */
const placeOf = (session: string, k: Kept) => `${session}:${k.line[0]}:${blockOf(k.item.id)}`;

/**
 * The items of `r`'s record before a place in it (the line that starts at the byte `at`, its block `block`), read from the
 * record itself and not from what is kept: the last ITEMS_MAX of them, and whether there are more before. Only the stretch
 * before the place is read: a megabyte, and four times as much while that holds too few (a long line, lines that are no part of
 * the conversation), back to the record's start, where the conversation begins (also what came before it was made shorter).
 * A tool's result is looked for a little past the place too, so a tool used right before it says how it went.
 */
async function before(r: Reading, at: number, block: number): Promise<{ page: Kept[]; more: boolean }> {
  for (let back = BACK; ; back *= 4) {
    const from = Math.max(0, at - back);
    const t: Reading = { session: r.session, path: r.path, offset: from, kept: [], dropped: 0, skipped: 0, uses: new Map(), old: new Map() };
    // From the byte before: the first line given is then what is left of the line that is cut there (nothing, when none is).
    let first = from > 0;
    await lines(r.path, first ? from - 1 : 0, (line, start) => {
      if (first) { first = false; return; }
      if (start > at && (!t.uses.size || start > at + AHEAD)) return false;
      const had = t.kept.length;
      if (r.numbersAt !== undefined && start + line.length + 1 >= r.numbersAt) t.numbers = true;
      take(t, line.toString("utf8"), [start, line.length]);
      // Of the place's own line only the blocks before it; past it nothing is new, only how a tool went.
      if (start < at) return;
      for (const k of t.kept.splice(had)) {
        if (start === at && blockOf(k.item.id) < block) t.kept.push(k);
        else if (k.use) t.uses.delete(k.use);
      }
    });
    if (t.kept.length > ITEMS_MAX || from === 0) return { page: t.kept.slice(-ITEMS_MAX), more: t.kept.length > ITEMS_MAX };
  }
}

/** One line of the record, read by its place. */
function lineAt(path: string, [start, bytes]: Where): string {
  const fd = openSync(path, "r");
  try { const buf = Buffer.alloc(bytes); readSync(fd, buf, 0, bytes, start); return buf.toString("utf8"); } finally { closeSync(fd); }
}

/** The conversations of the office's people, as read so far: one reading a person, gone on with at each asking. */
export class Talks {
  #home?: string;
  #readings = new Map<string, Reading>();
  #busy = new Map<string, Promise<unknown>>();
  /** `home`: the home folder Claude Code keeps its records under (`.claude/projects`), when not the user's own (tests). */
  constructor(opts: { home?: string } = {}) { this.#home = opts.home; }

  /**
   * The record of `who`'s conversation, when it may be read: Claude Code's, named by an id and nothing
   * else (no path), a plain file (no link) that really lies under Claude Code's folder of records.
   */
  #record(who: Whose): { path: string } | { why: NonNullable<Talk["why"]> } {
    if (who.platform !== "claude") return { why: "platform" };
    if (!who.session || !SESSION.test(who.session)) return { why: "no-session" };
    const path = claudeRecord(who.cwd, who.session, this.#home);
    if (!path) return { why: "no-file" };
    try {
      if (!path.endsWith(`${sep}${who.session}.jsonl`) || !lstatSync(path).isFile()) return { why: "no-file" };
      const projects = realpathSync(join(this.#home ? join(this.#home, ".claude") : process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"));
      if (!realpathSync(path).startsWith(projects + sep)) return { why: "no-file" };
    } catch { return { why: "no-file" }; }
    return { path };
  }

  /** How much of `id`'s conversation is held in memory, in characters: the items, and no result or note of theirs. */
  held(id: string): number { return JSON.stringify(this.#readings.get(id)?.kept ?? []).length; }

  /** One thing at a time a person: a second asking waits for the reading under way, and goes on from it. */
  #one<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.#busy.get(id) ?? Promise.resolve()).then(work, work);
    this.#busy.set(id, next.catch(() => {}));
    return next;
  }

  async #reading(who: Whose): Promise<Reading | { why: NonNullable<Talk["why"]> }> {
    const rec = this.#record(who);
    if ("why" in rec) { this.#readings.delete(who.id); return rec; }
    let r = this.#readings.get(who.id);
    try {
      // Another conversation, another file, or a record shorter than what was read of it: from its start.
      if (!r || r.session !== who.session || r.path !== rec.path || lstatSync(rec.path).size < r.offset) r = { session: who.session!, path: rec.path, offset: 0, kept: [], dropped: 0, skipped: 0, uses: new Map(), old: new Map() };
      this.#readings.set(who.id, r);
      await readOn(r);
    } catch { this.#readings.delete(who.id); return { why: "unreadable" }; }
    return r;
  }

  /**
   * `who`'s conversation: all of it (the last ITEMS_MAX things), or with `after` (a `cursor` given
   * before) what is new since and what changed since.
   */
  read(who: Whose, after?: string): Promise<Talk> {
    return this.#one(who.id, async () => {
      const r = await this.#reading(who);
      if ("why" in r) return { source: "none", why: r.why, cursor: "", reset: Boolean(after), more: false, skipped: 0, items: [] };
      const at = /^([0-9a-f-]{36}):(\d+)$/i.exec(after ?? ""), since = at && at[1] === r.session && Number(at[2]) <= r.offset ? Number(at[2]) : -1;
      const fresh = since < 0 ? [] : r.kept.filter((k) => k.rev > since);
      // Nothing to go on from, or more since than is given at once: everything again (its last ITEMS_MAX).
      const reset = Boolean(after) && (since < 0 || fresh.length > ITEMS_MAX), all = since < 0 || reset;
      const given = all ? r.kept.slice(-ITEMS_MAX) : fresh, more = all && (r.dropped > 0 || r.kept.length > given.length);
      return { source: "claude", cursor: `${r.session}:${r.offset}`, reset, more, ...(more && given.length ? { before: placeOf(r.session, given[0]) } : {}), skipped: r.skipped, items: given.map((k) => ({ ...k.item })) };
    });
  }

  /**
   * The page of `who`'s conversation before a place in it (`place`: the `before` a reading or a page gave): its ITEMS_MAX items
   * before that one, read from the record (see before()), back to the conversation's first. Undefined: the place is not one of
   * the conversation as it is read now (another conversation, no record), or the record could not be read.
   */
  older(who: Whose, place: string): Promise<Older | undefined> {
    return this.#one(who.id, async () => {
      const r = await this.#reading(who), at = /^([0-9a-f-]{36}):(\d{1,15}):(\d{1,6})$/i.exec(place);
      if ("why" in r || !at || at[1] !== r.session || Number(at[2]) >= r.offset) return undefined;
      let found: Awaited<ReturnType<typeof before>>;
      try { found = await before(r, Number(at[2]), Number(at[3])); } catch { return undefined; }
      // Only where each is, and what kind: its words are not held a second time.
      for (const k of found.page) { r.old.delete(k.item.id); r.old.set(k.item.id, { ...k, item: { id: k.item.id, kind: k.item.kind } as Item }); }
      for (const id of r.old.keys()) { if (r.old.size <= OLD_MAX) break; r.old.delete(id); }
      return { items: found.page.map((k) => ({ ...k.item })), more: found.more, ...(found.more ? { before: placeOf(r.session, found.page[0]) } : {}) };
    });
  }

  /**
   * One part of one item, in full (up to PART_MAX characters; `cut`: how many more there are): a long
   * "text", the office's "note" around a message, a tool's "result". Read from the record's line, keys
   * taken out. Undefined: that item is not in the conversation as it is read now, or has no such part.
   */
  part(who: Whose, id: string, what: PartKind): Promise<{ text: string; cut?: number } | undefined> {
    return this.#one(who.id, async () => {
      const r = await this.#reading(who);
      if ("why" in r) return undefined;
      const k = r.kept.find((x) => x.item.id === id) ?? r.old.get(id);
      if (!k) return undefined;
      let text: string | undefined;
      try {
        if (what === "result") {
          if (k.item.kind !== "tool" || !k.result) return undefined;
          const b = (JSON.parse(lineAt(r.path, k.result)).message?.content ?? []).find((x: any) => x?.type === "tool_result" && x.tool_use_id === k.use);
          text = b ? textOf(b.content) : undefined;
        } else {
          const content = JSON.parse(lineAt(r.path, k.line)).message?.content, n = Number(id.slice(id.lastIndexOf(".") + 1));
          if (k.item.kind === "office") { const o = fromOffice(textOf(Array.isArray(content) ? content.filter((b: any) => b?.type !== "tool_result") : content)); text = what === "note" ? o?.note : o?.text; }
          else if (what === "note") return undefined;
          else if (k.item.kind === "you" || k.item.kind === "error") text = textOf(Array.isArray(content) ? content.filter((b: any) => b?.type !== "tool_result") : content);
          else if (k.item.kind === "said") text = typeof content === "string" ? content : content?.[n]?.type === "text" ? content[n].text : undefined;
          else if (k.item.kind === "tool") text = content?.[n]?.type === "tool_use" ? sentOf(content[n].name, content[n].input)?.text : undefined;
        }
      } catch { return undefined; }
      if (typeof text !== "string") return undefined;
      const all = redact(text.trim());
      return all.length > PART_MAX ? { text: all.slice(0, PART_MAX), cut: all.length - PART_MAX } : { text: all };
    });
  }
}
