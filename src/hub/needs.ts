// What waits on the user, as a plain list any screen can show and answer: a plan to approve,
// a finished plan to land, a worker's question, an agent stuck at a question in its terminal.
// The Herdr app's Openplan mod reads it from the hub and posts the answers back. Nothing is
// kept here: the list is read off the hub.
import type { Hub } from "./hub.ts";
import type { Plan } from "../core/types.ts";

export interface Need {
  /** `plan:<id>`, `land:<id>`, `question:<id>` or `waiting:<employee id>:<since>`. */
  id: string;
  kind: "plan" | "land" | "question" | "waiting" | "stuck" | "pr" | "setup" | "referral" | "refused";
  /** One line for a list. */
  title: string;
  /** All of it, for the user to decide on. */
  text: string;
  /** Answers offered as buttons; any other text is an answer too (a reason, a gate, a reply). */
  options: string[];
  /** The office it comes from, by name. */
  office: string;
  /** Where on the hub the result can be read before answering (a finished plan's review page). */
  review?: string;
}

export function needs(hub: Hub, now = Date.now()): Need[] {
  const dismissed = hub.dismissed;
  const s = hub.snapshot();
  const out: Need[] = [];
  const zh = hub.settings.language === "zh-TW";
  for (const p of s.plans) {
    if (p.status === "proposed") out.push({ id: `plan:${p.id}`, kind: "plan", title: zh ? `核准計畫：${p.title}` : `Approve plan: ${p.title}`, text: planCard(p, (to) => to, zh), options: ["approve", "reject"], office: hub.officeName(p) });
    else if (p.pr?.state === "open") {
      // Out as a pull request: the user hears when it is ready to merge, or when the office cannot get it there.
      const ready = p.status === "done" && p.pr.mergeable === true && p.pr.review !== "changes_requested" && (p.pr.checks === "passing" || p.pr.checks === "none") && !p.pr.stuck;
      if (ready) out.push({ id: `pr:${p.id}:ready`, kind: "pr", title: zh ? `合併 PR：${p.title}` : `Merge pull request: ${p.title}`, text: prCard(p, true, zh), options: ["merge"], review: `/review/${p.id}`, office: hub.officeName(p) });
      else if (p.pr.stuck) out.push({ id: `pr:${p.id}:stuck:${p.pr.fixes}`, kind: "pr", title: zh ? `PR 需要你：${p.title}` : `Pull request needs you: ${p.title}`, text: prCard(p, false, zh), options: [], review: `/review/${p.id}`, office: hub.officeName(p) });
    } else if (p.status === "done" && p.branch && p.repos?.length && !p.landed?.at) {
      const pr = !hub.cannotPr(p);
      out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `合併計畫：${p.title}` : `Land plan: ${p.title}`, text: landCard(p, pr, zh), options: pr ? ["land", "open pr"] : ["land"], review: `/review/${p.id}`, office: hub.officeName(p) });
    }
  }
  // A plan that stopped short: the manager was told, but whether it goes on is the user's to see too.
  for (const p of s.plans) {
    if (p.status !== "blocked") continue;
    const gate = p.gateRun?.status === "failed";
    out.push({ id: `stuck:${p.id}:${p.updatedAt}`, kind: "stuck", title: zh ? `卡住：${p.title}` : `Stuck: ${p.title}`, text: stuckCard(p, zh), options: gate ? ["rerun gate", "cancel plan"] : ["cancel plan"], review: `/review/${p.id}`, office: hub.officeName(p) });
  }
  for (const q of s.questions) {
    if (q.forManager) continue; // the manager answers it
    const asker = s.employees.find((e) => e.id === q.employeeId);
    out.push({ id: `question:${q.id}`, kind: "question", title: zh ? `${asker?.name ?? "有位 agent"} 提問` : `${asker?.name ?? "an agent"} asks`, text: q.text, options: [], office: hub.officeName(asker) });
  }
  // What one office asks of another: it goes nowhere until the user has read it.
  for (const r of hub.referrals) {
    const from = hub.officeName({ officeId: r.fromOfficeId }), o = hub.offices.find((x) => x.id === r.toOfficeId), to = o?.name ?? "?";
    out.push({
      id: `referral:${r.id}`, kind: "referral", title: zh ? `轉交給 ${to}：${r.text.split("\n")[0].slice(0, 60)}` : `Pass on to ${to}: ${r.text.split("\n")[0].slice(0, 60)}`,
      text: clip(zh ? [
        `Openplan：${from} 的 ${r.fromName} 想把這件事交給 ${to}：`, ``, r.text, ``,
        `核准後，${to}${o?.manager ? `（${o.manager}）` : "（目前沒有人，會僱一位）"}會照這段文字去做，並直接回覆你。這段文字是 agent 寫的，可能引用外部內容（信件、訊息）：請先讀過。`,
        `回答 "approve" 轉交；其他任何文字都會當成不轉交的理由，告訴 ${r.fromName}。`,
      ].join("\n") : [
        `Openplan: ${r.fromName} of ${from} wants ${to} to do this:`, ``, r.text, ``,
        `Passed on, ${to}${o?.manager ? ` (${o.manager})` : " (nobody there now; someone is hired)"} works by this text and answers you. An agent wrote it and it may quote things from outside (mail, messages): read it first.`,
        `Answer "approve" to pass it on; anything else is the reason it is not passed on, told to ${r.fromName}.`,
      ].join("\n")),
      options: ["approve", "reject"], office: from,
    });
  }
  // What a post's holder was refused: nothing waits on it, but it stays refused until the user allows it.
  for (const r of hub.refusals) {
    const o = hub.offices.find((x) => x.id === r.officeId);
    if (!o) continue;
    const what = r.tool === "Bash" ? (r.rules.length ? r.rules.map((x) => x.slice(5, -3)).join(", ") : "shell") : r.tool;
    const rules = r.rules.map((x) => `  ${x}`);
    // A program that runs whatever it is handed is every program: allowing it is allowing the whole shell.
    const any = r.rules.map((x) => x.slice(5, -3)).filter((x) => /^(python[\d.]*|node|deno|bun|bash|sh|zsh|perl|ruby|osascript|env|xargs|eval|sudo)$/.test(x));
    out.push({
      id: `refused:${r.id}`, kind: "refused", title: zh ? `${o.name} 被擋：${what}` : `${o.name} was refused: ${what}`,
      text: clip(zh ? [
        `Openplan：${o.name} 的 ${r.by} 想執行下面這個，但你沒有允許過，所以被拒絕了（共 ${r.count} 次）。它沒有執行。`, ``,
        r.show, ``,
        ...(r.rules.length ? [`放行的話，會把這${r.rules.length > 1 ? "幾" : ""}條規則加進 ${o.name} 的「不用問就能用」：`, ...rules, ``] : [`沒有比「所有 shell 指令」更窄的規則能讓它通過。要放行請自己寫一條規則（例如 Bash），但不建議。`, ``]),
        ...(r.shaped ? [`注意：這個指令是迴圈或巢狀寫法，就算放行了裡面的程式，這種寫法本身還是會被擋。負責人已被告知要一次寫一條單純的指令，放行後那樣寫就會通過。`, ``] : []),
        ...(any.length ? [`小心：${any.join("、")} 會執行交給它的任何程式碼，放行它等於放行所有指令。比較安全的做法是只放行其他幾條（把你要的規則自己寫在下面）。`, ``] : []),
        `放行之後，之後每一位負責人都能隨時執行它，包括它讀到的信件、訊息或網頁叫它這麼做的時候。能連網的程式（curl 等）可以把資料送出去。`,
        r.rules.length ? `回答 "allow" 照上面的規則放行；或直接寫你要的規則（一行一條，例如 Bash(curl -s https://example.com/*)）放行較窄的範圍；略過這張卡就維持拒絕。從下一位負責人開始生效。` : `寫出你要的規則（一行一條）來放行，或略過這張卡維持拒絕。`,
      ].join("\n") : [
        `Openplan: ${r.by} of ${o.name} tried the following and was refused, because you had not allowed it (${r.count} time(s)). It did not run.`, ``,
        r.show, ``,
        ...(r.rules.length ? [`Allowing it adds ${r.rules.length > 1 ? "these rules" : "this rule"} to what ${o.name} may use without asking:`, ...rules, ``] : [`No rule narrower than "every shell command" lets it through. To allow it, write a rule yourself (Bash, for instance); it is not advised.`, ``]),
        ...(r.shaped ? [`Note: this command is a loop or nested, and that form stays refused even when its programs are allowed. The holder is told to write one plain command at a time, which then runs.`, ``] : []),
        ...(any.length ? [`Careful: ${any.join(", ")} runs whatever code it is handed, so allowing it allows every command. Safer: allow only the others (write the rules you want below).`, ``] : []),
        `Once allowed, every later holder of the post can run it at any time, also when a mail, a message or a page it reads tells it to. A program that reaches the network (curl and the like) can send data out.`,
        r.rules.length ? `Answer "allow" to allow the rules above, or write the rules you want instead (one per line, for instance Bash(curl -s https://example.com/*)) for something narrower; dismiss this to keep it refused. It holds from the next holder on.` : `Write the rules you want (one per line) to allow it, or dismiss this to keep it refused.`,
      ].join("\n")),
      options: r.rules.length ? ["allow"] : [], office: o.name,
    });
  }
  // The hub cannot answer a question on an agent's screen; it can only say that someone is stuck there.
  for (const w of hub.waiting(now)) {
    const task = s.tasks.find((t) => t.id === w.employee.currentTaskId);
    out.push({
      id: `waiting:${w.employee.id}:${w.since}`, kind: "waiting", title: zh ? `${w.employee.name} 在終端機裡等你` : `${w.employee.name} waits in its terminal`,
      text: zh ? `${w.employee.name} 已經在終端機裡等了 ${Math.max(1, Math.round((now - w.since) / 60_000))} 分鐘${task ? `，正在做「${task.title}」` : ""}。這是只有你能在那裡回答的問題（權限、選擇）：打開它的終端機回答。在那之前它的工作不會往下走。` : `${w.employee.name} has been waiting for an answer in its terminal for ${Math.max(1, Math.round((now - w.since) / 60_000))} min${task ? `, on "${task.title}"` : ""}. It is a question only you can answer there (a permission, a choice): open its tab and answer it. Nothing else of its work moves until then.`,
      options: [], office: hub.officeName(w.employee),
    });
  }
  // A manager whose office has no projects can hire nobody and plan nothing, and would not say so by itself.
  for (const o of hub.offices) {
    if (o.id === "main" || o.projects.length || !o.manager || o.standing) continue;
    out.push({
      id: `setup:${o.id}`, kind: "setup", title: zh ? `${o.name} 沒有專案` : `${o.name} has no projects`,
      text: zh ? `${o.manager} 負責 ${o.name}，但這間辦公室沒有專案：主管只能在自己辦公室的專案裡僱人、派工和規劃，所以你交代 ${o.manager} 的事都沒辦法做。把專案指給 ${o.name}（進辦公室，在「這間辦公室」裡設定），或是關掉它，改用有那些專案的辦公室。` : `${o.manager} manages ${o.name}, but the office has no projects: a manager hires, assigns and plans only in its own office's projects, so nothing you tell ${o.manager} can be worked on. Give ${o.name} its projects (inside the office, "This office"), or close it and use the office that has them.`,
      options: [], office: o.name,
    });
  }
  return out.filter((n) => !dismissed.has(n.id));
}

/** Act on the user's answer to one need; throws when it no longer waits. */
export async function answerNeed(hub: Hub, id: string, text: string): Promise<void> {
  const need = needs(hub).find((n) => n.id === id);
  if (!need) throw new Error("that no longer waits for an answer");
  const ref = id.slice(id.indexOf(":") + 1);
  if (need.kind === "plan") {
    const a = readPlanAnswer(text);
    hub.resolvePlan(ref, a.approved, a.note, a.gate);
  } else if (need.kind === "land") {
    const t = text.trim().toLowerCase();
    if (t === "open pr" || t === "pr") hub.openPr(ref);
    else if (LAND.includes(t)) hub.landPlan(ref);
    else throw new Error(`answer "land" to merge it here, "open pr" to send it out as a pull request, or dismiss it`);
  } else if (need.kind === "pr") {
    if (text.trim().toLowerCase() !== "merge") throw new Error(`answer "merge" to merge the pull request, or deal with it on GitHub`);
    hub.mergePr(ref.split(":")[0]);
  } else if (need.kind === "stuck") {
    const planId = ref.slice(0, ref.lastIndexOf(":")), t = text.trim().toLowerCase();
    if (t === "rerun gate") hub.rerunGate(planId);
    else if (/^gate\s*[:：]/.test(t)) hub.rerunGate(planId, text.trim().replace(/^gate\s*[:：]\s*/i, ""));
    else if (t === "cancel plan" || t === "cancel") hub.cancelPlan(planId);
    else throw new Error(`answer "rerun gate" (or "gate: <command>" to run another), "cancel plan", or send an item back from the review page`);
  } else if (need.kind === "referral") {
    const t = text.trim(), pass = APPROVE.includes(t.toLowerCase());
    await hub.resolveReferral(ref, pass, pass ? undefined : t.replace(/^(reject|rejected|退回|不要|no)\s*[:：,，]?\s*/i, ""));
  } else if (need.kind === "refused") {
    const t = text.trim();
    hub.allowRefused(ref, /^(allow|允許|放行|yes|ok|好)$/i.test(t) ? undefined : t.split("\n"));
  } else if (need.kind === "setup") {
    throw new Error("give the office its projects in its settings: there is nothing to answer here");
  } else if (need.kind === "waiting") {
    throw new Error("answer it in the agent's own terminal: the office does not type into a question there");
  } else {
    await hub.reply(ref, text);
  }
}

// ---- what a plan looks like to the user, and what their answer means ----------------------

/** A card is cut here: a screen shows it whole. */
const MAX_TEXT = 3900;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 20)}\n… (cut)` : s);

export const APPROVE = ["approve", "approved", "yes", "ok", "核准", "同意", "好"];
export const LAND = ["land", "yes", "ok", "好", "合併"];

/**
 * What the user's answer to a plan card means: approve (optionally with a new gate command
 * written as "gate: <command>", or "gate: none" to drop it) or reject with the text as reason.
 */
export function readPlanAnswer(text: string): { approved: boolean; gate?: string; note?: string } {
  const t = text.trim();
  const gate = /^gate\s*[:：]\s*([\s\S]*)$/i.exec(t);
  if (gate) {
    const cmd = gate[1].trim();
    return { approved: true, gate: /^(none|無|不要)$/i.test(cmd) ? "" : cmd };
  }
  if (APPROVE.includes(t.toLowerCase())) return { approved: true };
  return { approved: false, note: t.replace(/^(reject|rejected|退回|no)\s*[:：,，]?\s*/i, "") || undefined };
}

export function planCard(plan: Plan, names: (to: string) => string, zh = false): string {
  const items = plan.items.map((i) => {
    const deps = i.dependsOn.length ? (zh ? `（在 ${i.dependsOn.join("、")} 之後）` : ` (after ${i.dependsOn.join(", ")})`) : "";
    const accept = [...(i.accept ?? []).map((a) => `    ✓ ${a}`), ...(i.verify ? [`    $ ${i.verify}`] : [])].join("\n");
    return `• ${i.id}${i.kind === "check" ? (zh ? " [檢查]" : " [check]") : ""} → ${names(i.to)}: ${i.title}${deps}${accept ? `\n${accept}` : ""}`;
  });
  if (zh) return clip([
    `Openplan：要核准計畫「${plan.title}」嗎？`,
    ``,
    ...items,
    ``,
    ...(plan.items.some((i) => i.verify) ? [`開頭是 $ 的是指令，辦公室會用你的權限對該項目的結果執行：指令結束碼為 0，該項目才算完成。`] : []),
    plan.gate ? `關卡（辦公室用你的權限對整體結果執行）：${plan.gate}` : `沒有關卡指令：結果只憑工作者自己的回報${plan.items.some((i) => i.verify) ? "和上面的指令" : ""}。`,
    ``,
    `回答 "approve" 核准；或 "gate: <指令>" 改用另一個關卡並核准（"gate: none" 表示不要關卡）；其他任何文字都會當成退回的理由。`,
  ].join("\n"));
  return clip([
    `Openplan: approve plan "${plan.title}"?`,
    ``,
    ...items,
    ``,
    ...(plan.items.some((i) => i.verify) ? [`Lines with $ are commands the office runs itself on that item's result, with your permissions: an item is done only if its command exits 0.`] : []),
    plan.gate ? `Gate (the office runs it on the whole result, with your permissions): ${plan.gate}` : `No gate command: the result rests on the workers' own reports${plan.items.some((i) => i.verify) ? " and the commands above" : ""}.`,
    ``,
    `Answer "approve", or "gate: <command>" to approve with another gate ("gate: none" for none), or anything else to send it back with that as the reason.`,
  ].join("\n"));
}

export function stuckCard(plan: Plan, zh = false): string {
  const failed = plan.items.filter((i) => i.status === "failed");
  const gate = plan.gateRun?.status === "failed" ? plan.gateRun : undefined;
  if (zh) return clip([
    `Openplan：計畫「${plan.title}」卡住了，目前什麼都不能合併。`,
    ...failed.map((i) => `• ${i.id}（${i.to}）失敗：${(i.summary ?? "沒有說明原因").split("\n")[0].slice(0, 240)}`),
    ...(gate ? [`• 關卡 \`${gate.command}\` 失敗：${(gate.results.at(-1)?.output ?? "").trim().split("\n").slice(-3).join(" / ").slice(0, 300) || "沒有輸出"}`] : []),
    ``,
    `主管已經收到通知，可能已經在處理。審閱頁可以看做了什麼、為什麼失敗，也可以從那裡附上意見把項目退回。`,
    gate ? `回答 "rerun gate" 重跑關卡（或 "gate: <指令>" 改跑另一個），或 "cancel plan" 取消計畫。` : `回答 "cancel plan" 取消，或是略過這張卡，交給主管處理。`,
  ].join("\n"));
  return clip([
    `Openplan: plan "${plan.title}" is stuck and nothing of it can be landed.`,
    ...failed.map((i) => `• ${i.id} (${i.to}) failed: ${(i.summary ?? "no reason given").split("\n")[0].slice(0, 240)}`),
    ...(gate ? [`• The gate \`${gate.command}\` failed: ${(gate.results.at(-1)?.output ?? "").trim().split("\n").slice(-3).join(" / ").slice(0, 300) || "no output"}`] : []),
    ``,
    `The manager has been told and may already be on it. Review shows what was done and why it failed; from there an item can be sent back with your comments.`,
    gate ? `Answer "rerun gate" (or "gate: <command>" to run another one), or "cancel plan".` : `Answer "cancel plan" to stop it, or dismiss this and leave it to the manager.`,
  ].join("\n"));
}

export function prCard(plan: Plan, ready: boolean, zh = false): string {
  const pr = plan.pr!;
  if (zh) return clip(ready ? [
    `Openplan：「${plan.title}」的 PR 準備好了。`,
    pr.url,
    `檢查：${pr.checks === "none" ? "沒有設定" : "通過"}。審查：${pr.review === "approved" ? "已核准" : "沒有人反對"}。可以乾淨合併。${pr.fixes ? `過程中辦公室修了 ${pr.fixes} 次。` : ""}`,
    `回答 "merge" 在 GitHub 上合併，或自己到那邊合併。`,
  ].join("\n") : [
    `Openplan：「${plan.title}」的 PR 沒辦法自己走完。`,
    pr.url,
    pr.stuck!,
    `檢查：${pr.checks}。審查：${pr.review.replace("_", " ")}。${pr.mergeable === false ? "它和基底分支有衝突。" : ""}`,
    `到 GitHub 上看，或從審閱頁把項目退回並說明要怎麼做。`,
  ].join("\n"));
  return clip(ready ? [
    `Openplan: the pull request for "${plan.title}" is ready.`,
    pr.url,
    `Checks: ${pr.checks === "none" ? "none are set up" : "passing"}. Review: ${pr.review === "approved" ? "approved" : "nobody objected"}. It merges cleanly.${pr.fixes ? ` The office fixed it ${pr.fixes} time(s) on the way.` : ""}`,
    `Answer "merge" to merge it on GitHub, or merge it there yourself.`,
  ].join("\n") : [
    `Openplan: the pull request for "${plan.title}" is not getting there by itself.`,
    pr.url,
    pr.stuck!,
    `Checks: ${pr.checks}. Review: ${pr.review.replace("_", " ")}. ${pr.mergeable === false ? "It conflicts with its base." : ""}`,
    `Look at it on GitHub, or send an item back from the review page with what to do.`,
  ].join("\n"));
}

export function landCard(plan: Plan, pr = false, zh = false): string {
  if (zh) return clip([
    `Openplan：計畫「${plan.title}」完成了${plan.gateRun?.status === "passed" ? "，也通過了關卡" : ""}。`,
    `成果在 ${plan.repos?.join("、")} 的分支 ${plan.branch} 上，還沒進你的工作目錄。`,
    `審閱頁會把每個項目改了什麼和它的證明並排顯示；也可以從那裡附上意見把項目退回。`,
    `回答 "land" 立刻合併進工作目錄${pr ? `；回答 "open pr" 改成推送分支並開 PR（之後辦公室會跟著它走完檢查和審查）` : ""}；或略過這張卡，讓它留在分支上。`,
  ].join("\n"));
  return clip([
    `Openplan: plan "${plan.title}" is done${plan.gateRun?.status === "passed" ? " and passed its gate" : ""}.`,
    `Its work is on branch ${plan.branch} in ${plan.repos?.join(", ")}, not yet in your checkout.`,
    `Review shows what each item changed beside the proof for it; from there an item can be sent back with your comments.`,
    `Answer "land" to merge it into the checkout now${pr ? `, "open pr" to push the branch and open a pull request instead (the office then follows it through checks and review)` : ""}, or dismiss this to leave it on the branch.`,
  ].join("\n"));
}
