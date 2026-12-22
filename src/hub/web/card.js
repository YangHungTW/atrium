// Which things of a person's conversation are a message between people, and from whom to whom: read
// from an item of the hub's (src/hub/talk.ts) and nothing else. Nothing is drawn here.
//
// What came in is what the office sent (the hub tells its kind and, where the heading names one, who
// it is from). What went out is one of the office's own tools that hands words to someone: the hub
// gives its name and one line of what it was given; a hub that numbers its messages gives more: whom
// it is for, its title and its words, and whether the office took it. Whoever is not named in what the
// hub gives is not guessed: it is "辦公室". An item without what the later hub gives is read as before it.
import { officeName } from "./talk-item.js";

export const OFFICE_NAME = "辦公室", LEAD = "負責人", YOU = "你";
/** How the office's own tools are named in Claude Code's record: the MCP server "office". Another server's tool of the same name is not one. */
export const OFFICE_TOOL = "mcp__office__";
/**
 * The office's tools that hand words to someone, and what the hub's one line of each is:
 * "to" whom it is for, "text" how it begins, "title" its title, "id" a number that says nothing here.
 * `to`: whom it is for when the line does not say. `kind`: what it is called.
 */
export const SENDS = new Map([
  ["send_message", { kind: "同事訊息", line: "to" }],
  ["assign_task", { kind: "交辦", line: "to" }],
  ["ask_office", { kind: "跨辦公室的要求", line: "to" }],
  ["give_to_team", { kind: "轉交給團隊", line: "to" }],
  ["give_to_post", { kind: "轉交給崗位", line: "to" }],
  ["ask_manager", { kind: "提問", line: "text", to: LEAD }],
  ["ask_user", { kind: "提問", line: "text", to: YOU }],
  ["answer_user", { kind: "回答", line: "text", to: YOU }],
  ["report_done", { kind: "回報", line: "text", to: OFFICE_NAME }],
  ["propose", { kind: "會議提案", line: "text", to: "會議" }],
  ["hand_over", { kind: "交接", line: "text", to: "接手的人" }],
  ["convene_meeting", { kind: "召開會議", line: "title", to: "團隊" }],
  ["submit_plan", { kind: "計畫", line: "title", to: YOU }],
  ["answer_question", { kind: "回答", line: "id", to: "提問的人" }],
  ["reply_office", { kind: "跨辦公室的回答", line: "id", to: "提出要求的辦公室" }],
]);
/**
 * What is known of a message that went out, by the tool's state. The office answers a message it
 * refused (nobody of that name, too long) as it answers one it took: "ok" says only that it answered.
 */
export const SENT_STATE = { running: "送出中…", ok: "工具已回覆", error: "工具出錯，沒有送出" };
/** What the office did with a message it answered about, when the hub says (it gave the message a number, or answered without one). */
export const TAKEN = "辦公室已收下", NOT_TAKEN = "辦公室沒有收下";
/** Who sent a message when it is no colleague, as the hub's line before it says: in the user's words. */
export const SENDER = { user: YOU, manager: LEAD, routine: "例行工作", office: OFFICE_NAME };
/**
 * The office's tools whose words arrive in someone's conversation as a message (the others are for the user on the page, or kept
 * with the office): only for these is there somewhere to go to. report_done's goes to "辦公室", which is nobody to go to.
 */
const ARRIVES = new Set(["send_message", "assign_task", "ask_office", "give_to_team", "give_to_post", "ask_manager", "answer_question", "convene_meeting", "propose", "reply_office"]);
/**
 * Where a message that went out can be looked at where it arrived: { ref, name }, the number the office gave it and whom the card
 * says it is for. Null: it has no number (not taken, still running, a hub from before the numbers), it is no such message, or it
 * is for the user or the office, who have no conversation to go to. `card`: what cardOf read of `item`.
 */
export function linkOf(item, card) {
  if (card?.way !== "out" || item?.state !== "ok" || item.taken !== true || typeof item.ref !== "string" || item.ref.length !== 8) return null;
  // A question asked with ask_manager goes to the lead, or to the user when the office has none: only the hub knows which, and
  // only one it says went to the lead has a conversation to go to.
  if (item.name === `${OFFICE_TOOL}ask_manager` && item.asked !== "manager") return null;
  if (!ARRIVES.has(item.name.slice(OFFICE_TOOL.length)) || card.to === YOU || card.to === OFFICE_NAME) return null;
  return { ref: item.ref, name: card.to };
}
/** Whom a question asked with ask_manager went to, when the hub says: the user, or the lead by name. Undefined: not said (as before). */
const askedOf = (item) => (item.name !== `${OFFICE_TOOL}ask_manager` ? undefined : item.asked === "user" ? YOU : item.asked === "manager" ? (typeof item.to === "string" && item.to) || LEAD : undefined);
/** What a card says when its message turned out to be in the very conversation it is in: there is nowhere else to go. */
export const whyHere = (name) => `這一則沒有送到別人的對話：辦公室查到的是 ${name} 自己的對話，所以沒有跳過去。`;
/**
 * What a card says when its message was found but cannot be gone to: null when `jump` went there. `found`: what the hub answered
 * ({ employeeId, name, item }); `here`: whose conversation the card is in; `name`: whom the card says it is for.
 */
export function whyNotGone(found, here, name, jump) {
  if (found.employeeId === here.id) return whyHere(here.name);
  return jump?.(found) ? null : `這一則在 ${found.name ?? name} 的對話裡，但 ${found.name ?? name} 現在不在這個畫面上，開不了。`;
}
/** Why a message could not be gone to, in the user's words, by what the hub answered. `status`: 0 when it did not answer; `error`: what it said. */
export function whyNoLink(status, error, name) {
  if (status === 401) return "這個瀏覽器還沒有登入，所以查不到這一則在哪裡。先登入，再回來按一次。";
  // A hub from before this question has no such address: it takes "talk" for a person, and says they are gone.
  if (status === 404 && typeof error === "string" && error.startsWith("no message with that number")) return `在 ${name} 的對話裡找不到（可能太舊或還沒送到）`;
  if (status === 404 || status === 400) return "Atrium 更新後還沒有重開，所以還不能跳過去。重開 Atrium 之後再按一次。";
  return status ? `Atrium 回了 ${status}，沒有跳過去。再按一次。` : "連不到 Atrium，沒有跳過去。再按一次。";
}

/**
 * The kinds that come from the one who wrote them. Every other is passed on by the office or said by it: a report,
 * a meeting's results, another office's answer, "go on", and a kind this does not know (a later hub's).
 */
const DIRECT = new Set(["task", "meeting", "question", "message", "request", "reply"]);

/**
 * `item`: one of the hub's six kinds. `name`: whose conversation it is.
 * Null: not a message between people (drawn as before). Else
 * { way: "in" | "out", relay, from, to, kind, title, line, state }:
 * `relay`: the office passed it on or says it itself (in only). `line`: how what went out begins (out
 * only, "" when the hub's line is whom it is for, its title or a number). `state`: one of SENT_STATE (out only),
 * or TAKEN / NOT_TAKEN when the hub says which. Out, from a hub that gives the words themselves, also
 * `full: true` (the item's own text is all of it, and `line` is ""), and `taken` when the hub says.
 */
export function cardOf(item, name) {
  if (item?.kind === "office") {
    const answer = item.what === "answer", user = item.what === "request" && !item.fromName;
    // The user's own answer to their question: a card from 你 when the hub says where the answer's own words begin (a hub
    // that numbers its messages, for an answer with its line before it); else it stays as it was, the user's own and not a card.
    const mine = answer && item.fromName === "user" && Number.isInteger(item.head) && item.head > 0;
    if (answer && item.fromName === "user" && !mine) return null;
    const said = officeName(item), lead = answer && item.fromName === "manager";
    return {
      way: "in", relay: !(DIRECT.has(item.what) || lead || mine),
      // A name the heading or the message gives comes first; else who the hub's line says sent it; else as before that line.
      from: lead ? LEAD : mine ? YOU : item.fromName || (Object.hasOwn(SENDER, item.sender ?? "") ? SENDER[item.sender] : user ? YOU : OFFICE_NAME), to: name, kind: said.kind, title: said.title, line: "", state: "",
    };
  }
  if (item?.kind !== "tool" || typeof item.name !== "string" || !item.name.startsWith(OFFICE_TOOL)) return null;
  const tool = SENDS.get(item.name.slice(OFFICE_TOOL.length));
  if (!tool) return null;
  const line = typeof item.line === "string" ? item.line : "";
  // A hub that gives the words gives whom they are for and the title by name: the line (which is the first thing the tool was given that is words) is not asked.
  if (typeof item.text === "string") {
    const known = item.state === "ok" && typeof item.taken === "boolean";
    return {
      way: "out", relay: false, from: name, to: tool.line === "to" ? (typeof item.to === "string" && item.to) || OFFICE_NAME : askedOf(item) ?? tool.to, kind: tool.kind,
      title: typeof item.title === "string" ? item.title : "", line: "", state: known ? (item.taken ? TAKEN : NOT_TAKEN) : SENT_STATE[item.state] ?? SENT_STATE.ok,
      full: true, ...(known ? { taken: item.taken } : {}),
    };
  }
  return {
    way: "out", relay: false, from: name, to: tool.line === "to" ? line || OFFICE_NAME : tool.to, kind: tool.kind,
    title: tool.line === "title" ? line : "", line: tool.line === "text" ? line : "", state: SENT_STATE[item.state] ?? SENT_STATE.ok,
  };
}
