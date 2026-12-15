// What a plan, and each of its items, is said to be on the page: the plan list, its detail and the search.

export const ITEM_ST = { done: ["c-check", "✔ 完成"], running: ["c-work", "● 進行中"], queued: ["c-dim", "排隊中"], planned: ["c-dim", "還沒開始"], failed: ["c-wait", "✖ 失敗"], blocked: ["c-wait", "● 卡住"], cancelled: ["c-dim", "取消"] };
export const PLAN_ST = { proposed: "等你核准", running: "進行中", gating: "跑 gate 中", done: "完成", blocked: "卡住", rejected: "退回", cancelled: "取消" };
export const IN_MAIN = "已取消（內容已在 main）";

/** A cancelled plan whose work is in the checkout all the same (Plan.inMain, which the hub notes). */
const inMain = (p) => p?.status === "cancelled" && Boolean(p.inMain);

/** The plan's own word: landed, cancelled with its work in main, else its status. */
export const planLabel = (p) => (p.landed?.at ? "已合併" : inMain(p) ? IN_MAIN : PLAN_ST[p.status] ?? p.status);

/** The chip's colour of that word. */
export const planChip = (p, live) => (live ? "c-plan" : p.landed?.at || p.status === "done" || inMain(p) ? "c-check" : "c-dim");

/** An item's status as shown: what failed on the way of a plan whose work is in main is cancelled, not failed. */
export const itemStatus = (i, p) => (inMain(p) && (i.status === "failed" || i.status === "blocked") ? "cancelled" : i.status);
