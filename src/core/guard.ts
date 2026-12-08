// The framework's gate before anything leaves the office's hands: landing a plan in the user's
// checkout, opening a pull request (a push), and merging one. Whatever engine runs the flow, its
// "done" is only its word: the hub checks for itself that it ran the gate on exactly the commit
// that would go out and that it passed, that a review, when there is one, passed, that every
// repository is one of the office's projects, and that the user is the one asking. An engine
// that wants something merged gets a card for the user, never the merge (mergeRequested).
import type { GateRun } from "./types.ts";

/** What the user is told, in either language the page speaks. */
export interface Reason { en: string; zh: string }

/** Who asks for the action: only the user's own press lands, pushes or merges. */
export type Actor = "user" | "engine" | "agent";

export type GuardAction = "land" | "open_pr" | "merge_pr";

/** What the hub knows when the action is asked for, gathered from its own records and git. */
export interface GuardFacts {
  action: GuardAction;
  by: Actor;
  /** The command the user approved as the plan's gate; absent: the plan has none, and today's rules decide. */
  gate?: string;
  /** The hub's own last run of it. */
  gateRun?: Pick<GateRun, "status" | "results">;
  /** Each repository the action takes out: the commit that would go out, and what the gate ran on there. */
  repos: { root: string; commit: string | null; gated: string[]; inOffice: boolean }[];
  /** The review's conclusion (REVIEW.md), when the engine gave one. */
  review?: { verdict: string; summary?: string };
}

export type GuardVerdict = { ok: true } | { ok: false; reasons: Reason[] };

const WHAT: Record<GuardAction, Reason> = {
  land: { en: "landing", zh: "合併到你的 checkout" },
  open_pr: { en: "opening the pull request", zh: "開 PR" },
  merge_pr: { en: "merging the pull request", zh: "合併 PR" },
};
const short = (c: string) => c.slice(0, 8);

/** Whether the action may go ahead; if not, every reason, in plain words. */
export function check(f: GuardFacts): GuardVerdict {
  const reasons: Reason[] = [];
  const what = WHAT[f.action];
  if (f.by !== "user") {
    reasons.push({
      en: `Only you can ask for ${what.en}: the ${f.by} asked for it, and that is not enough.`,
      zh: `只有你按下才能${what.zh}；這次是${f.by === "engine" ? "引擎" : "agent"}要求的，不算數。`,
    });
  }
  if (f.gate?.trim()) {
    const run = f.gateRun;
    if (!run) {
      reasons.push({
        en: `The office has not run the gate (\`${f.gate}\`) on this result. The engine saying it is done is not enough.`,
        zh: `辦公室還沒有在這個結果上跑過關卡（\`${f.gate}\`）。引擎說做完了不算數。`,
      });
    } else if (run.status !== "passed") {
      reasons.push({
        en: `The gate (\`${f.gate}\`) ${run.status === "failed" ? "failed" : `is ${run.status}`} on this result, so it is not done, whatever the engine says.`,
        zh: `關卡（\`${f.gate}\`）在這個結果上${run.status === "failed" ? "沒有通過" : run.status === "running" ? "還在跑" : "被取消了"}，所以還沒完成，不管引擎怎麼說。`,
      });
    } else {
      for (const r of f.repos) {
        if (r.commit && r.gated.includes(r.commit)) continue;
        reasons.push(r.commit ? {
          en: `In ${r.root}, the gate passed on ${r.gated.length ? r.gated.map(short).join(", ") : "no commit the office knows"}, not on ${short(r.commit)}, which is what would go out. Run the gate again on it.`,
          zh: `在 ${r.root}，關卡通過的是 ${r.gated.length ? r.gated.map(short).join("、") : "辦公室不知道的 commit"}，不是要送出去的 ${short(r.commit)}。請在它上面重跑關卡。`,
        } : {
          en: `In ${r.root}, the office cannot find the commit that would go out, so it cannot tell whether the gate ran on it.`,
          zh: `在 ${r.root} 找不到要送出去的 commit，沒辦法確認關卡是在它上面跑的。`,
        });
      }
    }
  }
  if (f.review && f.review.verdict.trim().toLowerCase() !== "pass") {
    const said = f.review.summary?.trim() ? `: ${f.review.summary.trim().slice(0, 300)}` : "";
    reasons.push({
      en: `The review (REVIEW.md) says ${f.review.verdict}${said}. Only a review that passes lets it go out.`,
      zh: `審查（REVIEW.md）的結論是 ${f.review.verdict}${said ? `：${f.review.summary!.trim().slice(0, 300)}` : ""}。審查通過才能送出去。`,
    });
  }
  for (const r of f.repos) {
    if (r.inOffice) continue;
    reasons.push({
      en: `${r.root} is not one of this office's projects: the office does not take work out of it.`,
      zh: `${r.root} 不是這間辦公室的專案，辦公室不會從那裡送出任何東西。`,
    });
  }
  return reasons.length ? { ok: false, reasons } : { ok: true };
}

/** A refusal: the message in the user's language, and both languages in `reasons`. */
export class GuardError extends Error {
  readonly reasons: Reason[];
  constructor(action: GuardAction, reasons: Reason[], zh = false) {
    const what = WHAT[action];
    super(zh
      ? `沒有${what.zh}：\n${reasons.map((r) => `- ${r.zh}`).join("\n")}`
      : `Not ${what.en}:\n${reasons.map((r) => `- ${r.en}`).join("\n")}`);
    this.reasons = reasons;
  }
}

/** An engine asks for a merge: all it gets is this card for the user, who merges or does not. */
export interface MergeAsk {
  project: string;
  id: string;
  env: string;
  url?: string;
  /** The event's seq, so the same ask is one card however often it is read. */
  seq: number;
  at: number;
  office: string;
  /** The plan it is, when the hub has one by that id. */
  planId?: string;
}

/** The card's title and text for a merge an engine asks for. */
export function mergeAskCard(a: MergeAsk, zh = false): { title: string; text: string } {
  const where = `${a.project}/${a.id}`;
  return zh ? {
    title: `引擎要求合併：${where}（${a.env}）`,
    text: [
      `Atrium：${a.office} 的引擎認為 ${where} 在 ${a.env} 可以合併了${a.url ? `（${a.url}）` : ""}。`,
      ``,
      `引擎不會自己合併。${a.planId ? `回答 "merge" 由辦公室合併：合併前會先確認辦公室自己跑的關卡在這個 commit 上通過、審查是 pass，而且這是這間辦公室的專案。` : `這個需求沒有對應的計畫，請到審閱頁或 PR 上看過再自己決定。`}`,
    ].join("\n"),
  } : {
    title: `The engine asks to merge: ${where} (${a.env})`,
    text: [
      `Atrium: the engine of ${a.office} says ${where} is ready to merge in ${a.env}${a.url ? ` (${a.url})` : ""}.`,
      ``,
      `The engine merges nothing itself. ${a.planId ? `Answer "merge" to have the office merge it: first it checks that its own gate passed on that commit, that the review passed and that the project is this office's.` : `No plan of the office goes by that id: look at it on the review page or the pull request and decide yourself.`}`,
    ].join("\n"),
  };
}
