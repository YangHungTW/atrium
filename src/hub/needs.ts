// What waits on the user, as a plain list any screen can show and answer: a plan to approve,
// a finished plan to land, a worker's question, an agent stuck at a question in its terminal.
// The Herdr app's Atrium mod reads it from the hub and posts the answers back. Nothing is
// kept here: the list is read off the hub.
import { handoffWhyText, type Hold, type Hub } from "./hub.ts";
import { PLATFORM_LABEL } from "./persona.ts";
import type { Employee, HandoffWhy, Plan, Question, ReminderSettings, Task } from "../core/types.ts";
import { alreadyIn, contentThere, gateOutdated, nameOf, notPulled, nothingToLand } from "./review.ts";
import { reading } from "./git.ts";
import { testNote, testsWeakened, type BranchCheck } from "./verify.ts";
import type { DeskBranch } from "./hub.ts";

/** How the title of a card begins, in Chinese, while a team resolves its conflicts. The old page (app.html, ui/needs.js) tells that state by these very words: they stay as they are while it is in use. */
const RESOLVING_ZH = "解衝突中：";

/** How the title of a branch's card begins (Chinese, English) when its check was stopped at the time limit: not the same as a check that failed. */
export const OUT_OF_TIME = ["超過時間：", "Out of time: "] as const;

/** A length of time as a card says it: seconds below a minute and a half, minutes above. */
const lasted = (ms: number, zh: boolean) => (ms < 90_000 ? (zh ? `${Math.max(1, Math.round(ms / 1000))} 秒` : `${Math.max(1, Math.round(ms / 1000))} s`) : (zh ? `${Math.round(ms / 60_000)} 分鐘` : `${Math.round(ms / 60_000)} min`));

/** The first words of a card whose check was stopped at the time limit: that it says nothing about the tests, what the limit is, and what can be done. */
export function outOfTime(c: Pick<BranchCheck, "startedAt" | "endedAt">, limitMs: number, zh = false): string {
  const ran = lasted((c.endedAt ?? c.startedAt) - c.startedAt, zh), limit = lasted(limitMs, zh);
  return zh
    ? `辦公室的驗證指令跑了 ${ran}還沒跑完，被停掉了。這不代表有測試沒過。時間上限是 ${limit}；可以按「重新驗收」再跑一次。`
    : `The office's check ran for ${ran} without finishing and was stopped. This does not mean a test failed. The time limit is ${limit}; "recheck" runs it again.`;
}

/** What the office proved of a branch, in a few lines for its card: the check (with its output when it failed), the tests, the review. */
export function proofLines(b: DeskBranch, zh: boolean): string[] {
  const out: string[] = [], c = b.check, r = b.review;
  const last = (s: string | undefined, n: number) => (s ?? "").trim().split("\n").slice(-n).join("\n");
  if (b.checkCommand === null) out.push(zh ? "驗證：這個專案還沒有驗證指令，辦公室沒有跑任何東西。用自己的話寫「驗證指令：<指令>」可以設定（例如 npm test）。" : `Check: this project has no check command yet; the office ran nothing. Answer "check: <command>" to set one (npm test, say).`);
  else if (!c) out.push(zh ? `驗證：\`${b.checkCommand}\` 排隊中，辦公室會自己跑。` : `Check: \`${b.checkCommand}\` is queued; the office runs it itself.`);
  else if (c.status === "running" && c.queued) out.push(zh ? `驗證：\`${c.command}\` 排隊中，前面有別的指令在跑。` : `Check: \`${c.command}\` is queued behind another command the office is running.`);
  else if (c.status === "running") out.push(zh ? `驗證：辦公室正在跑 \`${c.command}\`…` : `Check: the office is running \`${c.command}\`…`);
  else if (c.status === "failed" && c.timedOut) {
    out.push(zh ? `驗證：辦公室在 ${c.commit.slice(0, 7)} 上跑 \`${c.command}\`，超過時間被停掉。停掉前最後印出的：` : `Check: the office ran \`${c.command}\` on ${c.commit.slice(0, 7)} and stopped it at the time limit. The last it printed:`);
    out.push("```", last(c.output, 15) || (zh ? "（沒有輸出）" : "(no output)"), "```");
  } else {
    const how = c.timedOut ? (zh ? "超過時間被停掉" : "killed at the time limit") : `exit ${c.exitCode}`;
    out.push(zh ? `驗證：辦公室在 ${c.commit.slice(0, 7)} 上跑了 \`${c.command}\` → ${c.status === "passed" ? "✓ 通過" : `✗ 沒過（${how}）`}` : `Check: the office ran \`${c.command}\` on ${c.commit.slice(0, 7)} → ${c.status === "passed" ? "✓ passed" : `✗ failed (${how})`}`);
    out.push("```", last(c.output, c.status === "passed" ? 4 : 15), "```");
  }
  const t = b.tests && testNote(b.tests, zh);
  if (t) out.push(t);
  if (b.wantsReview) {
    if (!r) out.push(zh ? `審查：改了 ${b.lines} 行${b.tests && testsWeakened(b.tests) ? "、動到測試" : ""}，驗證通過之後會請一位新同事審查。` : `Review: ${b.lines} lines${b.tests && testsWeakened(b.tests) ? " and the tests touched" : ""}; a fresh agent reviews it once the check passes.`);
    else if (r.status === "running") out.push(zh ? `審查：${r.reviewer ?? "審查的同事"} 正在審查（${r.platform}）。` : `Review: ${r.reviewer ?? "a reviewer"} is reviewing it (${r.platform}).`);
    else out.push(zh ? `審查（${r.reviewer ?? r.platform}）：${r.status === "passed" ? "✓ " : r.status === "failed" ? "✗ " : "沒有結果："}${(r.summary ?? "").slice(0, 1500)}` : `Review (${r.reviewer ?? r.platform}): ${r.status === "passed" ? "✓ " : r.status === "failed" ? "✗ " : "no verdict: "}${(r.summary ?? "").slice(0, 1500)}`);
  }
  return out;
}

export interface Need {
  /** `plan:<id>`, `land:<id>`, `question:<id>` or `waiting:<employee id>:<since>`. */
  id: string;
  kind: "plan" | "land" | "question" | "waiting" | "stuck" | "pr" | "setup" | "referral" | "refused" | "doc" | "branch" | "held";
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
  /** Since when it has waited on the user, when that is known. */
  since?: number;
  /** A plan to approve: its gate as it is now (none when it has none), and how many items it has. Beside the words, which are cut at a length. */
  gate?: string;
  items?: number;
  /** A referral: why it was not passed on straight between offices (the page words it from the code). */
  why?: HandoffWhy;
  /** A referral: the matter it belongs to (Handoff.thread), to find its hand-offs by. */
  thread?: string;
  /**
   * A referral: the request (or answer) itself, whole, as its office wrote it, however long; and
   * the card's own words before and after it. The page shows the request on its own, unfolded on
   * a press; `text` holds all three in one, cut at MAX_TEXT, for where only text goes.
   */
  body?: string;
  around?: [string, string];
  /** A worker's own branch to land (`branch:<root>\n<branch>`): where it is. */
  branch?: { root: string; branch: string };
  /**
   * A refusal: why a folder its command read can be given no rule, so that allowing what the card
   * offers (or nothing, when it offers none) would not let it through. `wide`: the root, the home
   * folder or above, or above the post's own folder; `pattern`: the path holds what a rule takes
   * as a pattern; `unresolved`: the path is not written out (~, a variable, a way up).
   */
  noRule?: "wide" | "pattern" | "unresolved";
  /** A refusal: the rules "allow" would add to what the post may use without asking, for the page to show them out of the card's text. */
  rules?: string[];
  /** A document shared for the user to look at (`doc:<root>\n<path>`): where it is, to open it. */
  doc?: { root: string; path: string };
}

export function needs(hub: Hub, now = Date.now()): Need[] {
  // Much of it is read off git: each repository is asked once in this reading where it stands, and what git said of it before is kept while it stands there (git.ts).
  return reading(() => needsNow(hub, now));
}

function needsNow(hub: Hub, now: number): Need[] {
  const dismissed = hub.dismissed;
  const s = hub.snapshot();
  const out: Need[] = [];
  const zh = hub.settings.language === "zh-TW";
  // A finished plan the user merged themselves is landed: it has no card (the snapshot's plans are the hub's own, so they show it at once).
  hub.noteMergedOutside();
  for (const p of s.plans) {
    if (p.status === "proposed") out.push({ id: `plan:${p.id}`, kind: "plan", title: zh ? `核准計畫：${p.title}` : `Approve plan: ${p.title}`, text: planCard(p, (to) => to, zh), options: ["approve", "reject"], office: hub.officeName(p), since: p.updatedAt, ...(p.gate?.trim() ? { gate: p.gate } : {}), items: p.items.length });
    else if (p.pr?.state === "open") {
      // Out as a pull request: the user hears when it is ready to merge, or when the office cannot get it there.
      const ready = p.status === "done" && p.pr.mergeable === true && p.pr.review !== "changes_requested" && (p.pr.checks === "passing" || p.pr.checks === "none") && !p.pr.stuck;
      if (ready) out.push({ id: `pr:${p.id}:ready`, kind: "pr", title: zh ? `PR 可以合併：${p.title}` : `Merge pull request: ${p.title}`, text: prCard(p, true, zh), options: ["merge"], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
      else if (p.pr.stuck) out.push({ id: `pr:${p.id}:stuck:${p.pr.fixes}`, kind: "pr", title: zh ? `PR 卡住，要你看：${p.title}` : `Pull request needs you: ${p.title}`, text: prCard(p, false, zh), options: [], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
    } else if (p.pr?.state === "merged" && !dismissed.has(`land:${p.id}:pull`) && notPulled(p)) {
      // Merged on GitHub, and the folder here has not pulled it: told, with nothing to press (it goes when the folder has it, or when put aside).
      out.push({ id: `land:${p.id}:pull`, kind: "land", title: zh ? `已經在 GitHub 合併，你的專案資料夾還沒拉下來：${p.title}` : `Merged on GitHub, not pulled here yet: ${p.title}`, text: notPulledCard(p, zh), options: [], review: `/review/${p.id}`, office: hub.officeName(p), since: p.landed!.at });
    } else if (p.status === "done" && p.branch && p.repos?.length && !p.landed?.at) {
      // Nothing to land: the user is told why and what to do, not offered a land that would bring nothing.
      const empty = nothingToLand(p, zh);
      if (empty) {
        out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `計畫做完了，沒有改動要合併：${p.title}` : `Nothing to land: ${p.title}`, text: contentThere(p) ? thereCard(p, empty, zh) : emptyLandCard(p, empty, zh), options: [], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
        continue;
      }
      // Conflict resolution already dispatched to a team: hold buttons until it finishes.
      const resolving = hub.resolvingPlanOf(p.id);
      if (resolving) {
        const clashes = hub.planClashes(p);
        out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `${RESOLVING_ZH}${p.title}` : `Resolving: ${p.title}`, text: resolvingPlanCard(p, resolving.by, clashes, zh), options: [], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
        continue;
      }
      // Conflicts with current checkout: hide Land and offer one-click conflict resolution instead.
      const clashes = hub.planClashes(p);
      if (clashes.length) {
        out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `合併不了，和你的專案資料夾衝突：${p.title}` : `Cannot land plan: ${p.title}`, text: conflictPlanCard(p, clashes, zh), options: ["resolve"], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
        continue;
      }
      // The branch moved after the gate passed: Land would only be refused by the guard, so the card offers the way to it.
      const outdated = gateOutdated(p, zh);
      if (outdated) {
        out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `要重跑關卡才能合併：${p.title}` : `Run the gate again to land: ${p.title}`, text: outdatedLandCard(p, outdated, zh), options: ["rerun gate"], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
        continue;
      }
      const pr = !hub.cannotPr(p);
      out.push({ id: `land:${p.id}`, kind: "land", title: zh ? `可以合併：${p.title}` : `Land plan: ${p.title}`, text: landCard(p, pr, zh, alreadyIn(p)), options: pr ? ["land", "open pr"] : ["land"], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
    }
  }
  // A plan that stopped short: the manager was told, but whether it goes on is the user's to see too.
  for (const p of s.plans) {
    if (p.status !== "blocked") continue;
    const gate = p.gateRun?.status === "failed";
    // Its manager's to put right while they are at it; the user's to decide in every other case, and where it cannot be told.
    const m = s.employees.find((e) => e.id === p.proposedBy) ?? hub.managerOf(p.officeId);
    const theirs = stuckWithManager(p, m, s.tasks, s.questions);
    const head = (theirs ? STUCK_MANAGER : STUCK_YOURS)[zh ? 0 : 1];
    out.push({ id: `stuck:${p.id}:${p.updatedAt}`, kind: "stuck", title: `${head}${p.title}`, text: stuckCard(p, zh, theirs), options: gate ? ["rerun gate", "cancel plan"] : ["cancel plan"], review: `/review/${p.id}`, office: hub.officeName(p), since: p.updatedAt });
  }
  for (const q of s.questions) {
    if (q.forManager) continue; // the manager answers it
    const asker = s.employees.find((e) => e.id === q.employeeId);
    out.push({ id: `question:${q.id}`, kind: "question", title: zh ? `${asker?.name ?? "有位同事"} 問你` : `${asker?.name ?? "an agent"} asks`, text: q.text, options: q.options ?? [], office: hub.officeName(asker), since: q.createdAt });
  }
  // What one office asks of (or answers to) another and may not hand straight over: it goes nowhere until the user has read it.
  for (const r of hub.referrals) {
    const from = hub.officeName({ officeId: r.fromOfficeId }), o = hub.offices.find((x) => x.id === r.toOfficeId), to = o?.name ?? "?";
    const first = r.text.split("\n")[0].slice(0, 60), reply = Boolean(r.replyTo);
    const [head, tail] = zh ? [
      [reply ? `Atrium：${from} 的 ${r.fromName} 回答 ${to} 的請求：` : `Atrium：${from} 的 ${r.fromName} 想把這件事交給 ${to}：`],
      [
        reply ? `同意轉交後，這段回答會交給 ${to}${o?.manager ? `（${o.manager}）` : "（目前沒有人，會僱一位）"}。這段文字是同事寫的，可能引用外部內容（信件、訊息）：請先讀過。`
          : `同意轉交後，${to}${o?.manager ? `（${o.manager}）` : "（目前沒有人，會僱一位）"}會照這段文字去做，並把結果回給 ${r.fromName}。這段文字是同事寫的，可能引用外部內容（信件、訊息）：請先讀過。`,
      ],
    ] : [
      [reply ? `Atrium: ${r.fromName} of ${from} answers ${to}'s request:` : `Atrium: ${r.fromName} of ${from} wants ${to} to do this:`],
      [
        reply ? `Passed on, the answer goes to ${to}${o?.manager ? ` (${o.manager})` : " (nobody there now; someone is hired)"}. An agent wrote it and it may quote things from outside (mail, messages): read it first.`
          : `Passed on, ${to}${o?.manager ? ` (${o.manager})` : " (nobody there now; someone is hired)"} works by this text and answers ${r.fromName}. An agent wrote it and it may quote things from outside (mail, messages): read it first.`,
        `Answer "approve" to pass it on; anything else is the reason it is not passed on, told to ${r.fromName}.`,
      ],
    ];
    // The page says why it waits in a box of its own: its words after the request leave that line out.
    const whyLine = r.why ? [`Why it waits on you: ${handoffWhyText(r.why)}.`] : [];
    out.push({
      id: `referral:${r.id}`, kind: "referral",
      title: reply ? (zh ? `回答 ${to}：${first}` : `Answer to ${to}: ${first}`) : zh ? `轉交給 ${to}：${first}` : `Pass on to ${to}: ${first}`,
      text: clip([...head, ``, r.text, ``, ...tail, ...whyLine].join("\n")),
      body: r.text, around: [head.join("\n"), tail.join("\n")],
      options: ["approve", "reject"], office: from, since: r.createdAt, ...(r.why ? { why: r.why } : {}), ...(r.thread ? { thread: r.thread } : {}),
    });
  }
  // What a post's holder was refused: nothing waits on it, but it stays refused until the user allows it.
  for (const r of hub.refusals) {
    const o = hub.offices.find((x) => x.id === r.officeId);
    if (!o) continue;
    // A program by its name, a folder to read by its own name (the card's text has the whole path).
    const named = (x: string) => x.startsWith("Read(") ? `${zh ? "讀取 " : "reading "}${x.slice(5, -4).split("/").pop()}` : x.slice(5, -3);
    const what = r.tool === "Bash" ? (r.rules.length ? r.rules.map(named).join(", ") : "shell") : r.tool;
    const rules = r.rules.map((x) => `  ${x}`);
    // A program that runs whatever it is handed is every program: allowing it is allowing the whole shell.
    const any = r.rules.filter((x) => x.startsWith("Bash(")).map((x) => x.slice(5, -3)).filter((x) => /^(python[\d.]*|node|deno|bun|bash|sh|zsh|perl|ruby|osascript|env|xargs|eval|sudo)$/.test(x));
    // Folders it may read with its commands: nothing is run by such a rule, and nothing written.
    const reads = r.rules.filter((x) => x.startsWith("Read("));
    const noRule = r.noRule && (zh ? {
      wide: "這個指令只是讀取，但它讀的資料夾範圍太大（根目錄、家目錄或更上層，或這個職務資料夾的上層），辦公室不會建議開放這麼大的範圍。",
      pattern: "這個指令只是讀取，但它讀的路徑含有規則會當成萬用字元的符號（* ? [ ] 等），辦公室寫不出只開放那個資料夾的規則。",
      unresolved: "這個指令只是讀取，但它的路徑沒有寫完整（用了 ~、變數或 ..），辦公室看不出它讀的是哪個資料夾。",
    } : {
      wide: "The command only reads, but of a folder too wide to open (the root, your home folder or above, or above this post's own folder): the office proposes no rule that wide.",
      pattern: "The command only reads, but its path holds what a rule takes as a pattern (* ? [ ] and the like): the office cannot write a rule for that folder alone.",
      unresolved: "The command only reads, but its path is not written out (~, a variable, or ..): the office cannot tell which folder it read.",
    })[r.noRule];
    const none = noRule
      ? [noRule, zh ? "這張卡不能直接放行。要讓它通過，自己寫一條讀取規則（例如 Read(//Users/你/某個資料夾/**)，只開放它需要的那個資料夾）；不需要就略過。" : "It cannot be allowed as it is. To let it through, write a Read rule yourself (for instance Read(//Users/you/a folder/**), for the one folder it needs); otherwise dismiss this.", ``]
      : [zh ? `沒有比「所有 shell 指令」更窄的規則能讓它通過。要放行請自己寫一條規則（例如 Bash），但不建議。` : `No rule narrower than "every shell command" lets it through. To allow it, write a rule yourself (Bash, for instance); it is not advised.`, ``];
    out.push({
      id: `refused:${r.id}`, kind: "refused", title: zh ? `${o.name} 被擋下：${what}` : `${o.name} was refused: ${what}`,
      text: clip(zh ? [
        `Atrium：${o.name} 的 ${r.by} 想執行下面這個，但你沒有允許過，所以被拒絕了（共 ${r.count} 次）。它沒有執行。`, ``,
        r.show, ``,
        ...(r.rules.length ? [`放行的話，會把這${r.rules.length > 1 ? "幾" : ""}條規則加進 ${o.name} 的「不用問就能用」：`, ...rules, ``] : none),
        ...(r.rules.length && noRule ? [`注意：只放行上面的規則還不夠。${noRule}`, ``] : []),
        ...(reads.length ? [`Read 規則只讓它的指令讀${reads.length > 1 ? "這幾個" : "那個"}資料夾裡的檔案，不能寫入，也不會多執行什麼。`, ``] : []),
        ...(r.shaped ? [`注意：這個指令是迴圈或巢狀寫法，就算放行了裡面的程式，這種寫法本身還是會被擋。負責人已被告知要一次寫一條單純的指令，放行後那樣寫就會通過。`, ``] : []),
        ...(any.length ? [`小心：${any.join("、")} 會執行交給它的任何程式碼，放行它等於放行所有指令。比較安全的做法是只放行其他幾條（把你要的規則自己寫在下面）。`, ``] : []),
        `放行之後，之後每一位負責人都能隨時執行它，包括它讀到的信件、訊息或網頁叫它這麼做的時候。能連網的程式（curl 等）可以把資料送出去。`,
        r.rules.length ? `也可以自己寫規則（一行一條，例如 Bash(curl -s https://example.com/*)）只放行較窄的範圍。放行從下一位負責人開始生效；略過這張卡就維持拒絕。` : `寫出你要的規則（一行一條）來放行，或略過這張卡維持拒絕。`,
      ].join("\n") : [
        `Atrium: ${r.by} of ${o.name} tried the following and was refused, because you had not allowed it (${r.count} time(s)). It did not run.`, ``,
        r.show, ``,
        ...(r.rules.length ? [`Allowing it adds ${r.rules.length > 1 ? "these rules" : "this rule"} to what ${o.name} may use without asking:`, ...rules, ``] : none),
        ...(r.rules.length && noRule ? [`Note: the rules above alone do not let it through. ${noRule}`, ``] : []),
        ...(reads.length ? [`A Read rule lets its commands read the files in ${reads.length > 1 ? "those folders" : "that folder"}: nothing is written by it, and nothing more is run.`, ``] : []),
        ...(r.shaped ? [`Note: this command is a loop or nested, and that form stays refused even when its programs are allowed. The holder is told to write one plain command at a time, which then runs.`, ``] : []),
        ...(any.length ? [`Careful: ${any.join(", ")} runs whatever code it is handed, so allowing it allows every command. Safer: allow only the others (write the rules you want below).`, ``] : []),
        `Once allowed, every later holder of the post can run it at any time, also when a mail, a message or a page it reads tells it to. A program that reaches the network (curl and the like) can send data out.`,
        r.rules.length ? `Answer "allow" to allow the rules above, or write the rules you want instead (one per line, for instance Bash(curl -s https://example.com/*)) for something narrower; dismiss this to keep it refused. It holds from the next holder on.` : `Write the rules you want (one per line) to allow it, or dismiss this to keep it refused.`,
      ].join("\n")),
      options: r.rules.length ? ["allow"] : [], office: o.name, since: r.at, ...(r.rules.length ? { rules: r.rules } : {}), ...(r.noRule ? { noRule: r.noRule } : {}),
    });
  }
  // Someone stuck at a question in their terminal: a choice read off their screen is answered from here (its key pressed there); anything else only in the terminal.
  for (const w of hub.waiting(now)) {
    const task = s.tasks.find((t) => t.id === w.employee.currentTaskId);
    out.push({
      id: `waiting:${w.employee.id}:${w.since}`, kind: "waiting", title: zh ? `${w.employee.name} 在終端機裡等你` : `${w.employee.name} waits in its terminal`,
      ...(w.choice ? {
        title: zh ? `${w.employee.name} 在等你選` : `${w.employee.name} waits for your pick`,
        text: [w.choice.question || (zh ? "它的終端機上有一個選擇在等你。" : "A choice waits for you in its terminal."), task ? (zh ? `（正在做「${task.title}」）` : `(on "${task.title}")`) : ""].filter(Boolean).join("\n"),
        options: w.choice.choices.map((c) => c.label), office: hub.officeName(w.employee), since: w.since,
      } : {
      text: zh ? `${w.employee.name} 已經在終端機裡等了 ${Math.max(1, Math.round((now - w.since) / 60_000))} 分鐘${task ? `，正在做「${task.title}」` : ""}。這是只有你能在那裡回答的問題（權限、選擇）：打開它的終端機回答。在那之前它的工作不會往下走。` : `${w.employee.name} has been waiting for an answer in its terminal for ${Math.max(1, Math.round((now - w.since) / 60_000))} min${task ? `, on "${task.title}"` : ""}. It is a question only you can answer there (a permission, a choice): open its tab and answer it. Nothing else of its work moves until then.`,
      options: [], office: hub.officeName(w.employee), since: w.since,
      }),
    });
  }
  // Work that waits only because of the user's own limits: at once when its platform is switched off (it never
  // starts until the user changes that), after HELD_ALERT_MIN when a limit on how much runs at once holds it.
  for (const h of hub.held()) {
    if (h.hold.why !== "off" && now - h.since < HELD_ALERT_MIN * 60_000) continue;
    out.push({
      id: `held:${h.employee.id}:${h.task.id}:${h.hold.why}`, kind: "held",
      title: zh ? `${h.employee.name} 的工作沒有開始` : `${h.employee.name}'s work has not started`,
      text: heldCard(h.employee.name, h.employee.platform, h.task.title, h.hold, Math.max(1, Math.round((now - h.since) / 60_000)), zh),
      options: [], office: hub.officeName(h.employee), since: h.since,
    });
  }
  // A manager whose office has no projects can hire nobody and plan nothing, and would not say so by itself.
  for (const o of hub.offices) {
    if (o.id === "main" || o.projects.length || !o.manager || o.standing || o.group) continue;
    out.push({
      id: `setup:${o.id}`, kind: "setup", title: zh ? `${o.name} 沒有專案` : `${o.name} has no projects`,
      text: zh ? `${o.manager} 負責 ${o.name}，但這間辦公室沒有專案：負責人只能在自己辦公室的專案裡僱人、派工和規劃，所以你交代 ${o.manager} 的事都沒辦法做。把專案指給 ${o.name}（進辦公室，在「這間辦公室」裡設定），或是關掉它，改用有那些專案的辦公室。` : `${o.manager} manages ${o.name}, but the office has no projects: a manager hires, assigns and plans only in its own office's projects, so nothing you tell ${o.manager} can be worked on. Give ${o.name} its projects (inside the office, "This office"), or close it and use the office that has them.`,
      options: [], office: o.name,
    });
  }
  // Work done outside plans, on a worker's own branch: nothing reaches the checkout until the user lands it.
  for (const b of hub.deskBranches) {
    if (b.working) continue;
    const office = hub.offices.find((o) => o.id === b.officeId)?.name ?? "";
    const head = b.subjects[0] ?? b.branch;
    // With its team (to resolve, or to judge): no button until they are done, so it is asked once.
    const under = hub.resolvingOf(b.root, b.branch);
    if (under) {
      const who = under.task.assigneeName ?? (zh ? "團隊" : "The team");
      out.push({
        id: `branch:${b.root}\n${b.branch}`, kind: "branch", branch: { root: b.root, branch: b.branch }, office, options: [],
        title: under.kind === "resolve" ? (zh ? `${RESOLVING_ZH}${b.name} 的工作` : `Resolving: ${b.name}'s work`) : under.kind === "fix" ? (zh ? `團隊正在修：${b.name} 的工作` : `Being fixed: ${b.name}'s work`) : (zh ? `團隊正在判斷 ${b.name} 的工作` : `Being judged: ${b.name}'s work`),
        text: under.kind === "resolve"
          ? (zh ? `${who} 正在把分支 ${b.branch} 合進現在的內容、解決衝突（${b.clash.join("、")}）。好了之後會出現一張可以合併的卡。` : `${who} is merging ${b.branch} into what the project has now and resolving the conflicts (${b.clash.join(", ")}). A card to land it comes when it is done.`)
          : under.kind === "fix"
          ? (zh ? `你把分支 ${b.branch} 退回了，${b.name} 已經離開，所以 ${who} 正在接手修。修好之後會再出現一張卡。` : `You sent ${b.branch} back and ${b.name} has left, so ${who} is fixing it. A card comes when it is done.`)
          : (zh ? `${who} 正在看分支 ${b.branch} 還需不需要，會告訴你建議合併還是刪除。看完之後這張卡會回到可以按的樣子。` : `${who} is looking at whether ${b.branch} is still wanted and will tell you whether to land it or delete it. Then this card has its buttons again.`),
      });
      continue;
    }
    // Clashing with the checkout: a land would only be refused, so the card says so and offers none.
    if (b.clash.length) {
      out.push({
        id: `branch:${b.root}\n${b.branch}`, kind: "branch", branch: { root: b.root, branch: b.branch }, office, options: ["resolve", "judge", ...(b.employeeId ? [] : ["delete branch"])],
        title: zh ? `合併不了 ${b.name} 的工作：${head}` : `Cannot land ${b.name}'s work: ${head}`,
        text: clip([
          zh ? `${b.name} 在計畫之外做的工作（分支 ${b.branch}，${b.ahead} 個提交）和專案 ${nameOf(b.root)} 現在的內容衝突，衝突的檔案：${b.clash.join("、")}。` : `Work ${b.name} did outside a plan (branch ${b.branch}, ${b.ahead} commit(s)) clashes with what ${b.root} has now, in ${b.clash.join(", ")}.`,
          "", ...b.subjects.map((s) => `• ${s}`),
          "", zh ? "多半是專案已經往前走了的舊工作。還要的話，按「解衝突」交給那個團隊：他們把它合進現在的內容、解決衝突，好了之後會出現一張可以合併的卡。不確定的話按「請團隊判斷」，他們看過後告訴你還要不要。不要了就按「刪除分支」（會先問你一次；辦公室記下它指到哪裡，要的話還能救回來）。" : `Most often old work the project has moved past. If it is still wanted, answer "resolve": its team merges it into what the project has now and resolves the conflicts, and a card to land it comes when that is done. Not sure: "judge", and its team tells you whether it is still wanted. Not wanted: "delete branch" (where it pointed is kept, so it can be made again).`,
        ].join("\n")),
      });
      continue;
    }
    // What the office proved of it decides the buttons: landing what is not proven is the user's call, asked plainly.
    const unproven = hub.unproven(b), failed = b.check?.status === "failed" || b.review?.status === "failed";
    // Stopped at the time limit is not a test that failed: the card says which, in its title and its first words.
    const late = Boolean(unproven) && b.check?.status === "failed" && Boolean(b.check.timedOut) && b.review?.status !== "failed";
    const proof = proofLines(b, zh);
    out.push({
      id: `branch:${b.root}\n${b.branch}`, kind: "branch", branch: { root: b.root, branch: b.branch }, office,
      title: late ? `${OUT_OF_TIME[zh ? 0 : 1]}${zh ? `${b.name} 的工作` : `${b.name}'s work`}${zh ? "：" : ": "}${head}` : unproven ? (failed ? (zh ? `沒通過：${b.name} 的工作：${head}` : `Not passed: ${b.name}'s work: ${head}`) : (zh ? `辦公室正在驗證 ${b.name} 的工作：${head}` : `Being verified: ${b.name}'s work: ${head}`)) : (zh ? `合併 ${b.name} 的工作：${head}` : `Land ${b.name}'s work: ${head}`),
      text: clip([
        ...(late ? [outOfTime(b.check!, hub.commandLimitMs, zh), ""] : []),
        zh ? `${b.name} 在計畫之外做的工作，在分支 ${b.branch}，有 ${b.ahead} 個提交還不在專案 ${nameOf(b.root)} 裡。` : `Work ${b.name} did outside a plan, on the branch ${b.branch}: ${b.ahead} commit(s) ${b.root} does not have yet.`,
        "", ...b.subjects.map((s) => `• ${s}`),
        ...(b.files.length ? ["", zh ? `改到的檔案：${b.files.join("、")}` : `Files: ${b.files.join(", ")}`] : []),
        ...(proof.length ? ["", ...proof] : []),
        "", late ? (zh ? "按「重新驗收」再跑一次。也可以「退回」交給做的人看，或確定要的話「照樣合併」。" : `Answer "recheck" to run it again. Or "send back" to whoever did it, or "land anyway".`) : unproven
          ? (failed ? (zh ? "按「退回」把上面的結果交給做的人修，修好會再驗證一次。確定要的話也可以「照樣合併」。" : `Answer "send back" to give the above to whoever did it to fix; it is checked again after. Or "land anyway".`)
            : (zh ? "辦公室驗證完會更新這張卡。不想等的話可以「照樣合併」。" : `This card changes when the office has verified it. Or "land anyway" without waiting.`))
          : (zh ? "按「合併」把它合併進你的專案資料夾（和你現在的內容衝突時不會動任何東西，會告訴你哪些檔案）。不會推送出去。" : `Answer "land" to merge it into your checkout (refused, with nothing changed, if it clashes with what the checkout has). Nothing is pushed.`),
      ].join("\n")),
      options: [...(unproven ? [...(failed ? ["send back"] : []), "land anyway"] : ["land"]), ...(b.check && b.check.status !== "running" ? ["recheck"] : []), "judge", ...(b.employeeId ? [] : ["delete branch"])],
    });
  }
  // Documents an agent asked the user to look at before the work goes on.
  for (const d of hub.docs.toReview) {
    const name = d.path.split("/").pop()!, office = hub.offices.find((o) => o.id === d.share.officeId)?.name ?? "";
    out.push({ id: `doc:${d.root}\n${d.path}`, kind: "doc", title: zh ? `看文件：${name}` : `Look at: ${name}`, text: [zh ? `${d.share.byName} 請你看這份文件。` : `${d.share.byName} asks you to look at this document.`, d.share.note ?? ""].filter(Boolean).join("\n"), options: ["seen"], office, since: d.share.at, doc: { root: d.root, path: d.path } });
  }
  return out.filter((n) => !dismissed.has(n.id));
}

// ---- how much waits on the user, and when to remind them of it ------------------------------
// Only counted and said: however much waits, no work is held back or put off for it.

/** The four kinds of what waits on the user, by what the user does about it. */
export type NeedGroup = "approve" | "answer" | "stuck" | "merge";

/** Approve: a plan, or what one office passes to another. Answer: a question, or one asked in a terminal. Merge: a finished plan or a ready pull request. Stuck: everything else that needs the user to step in. */
export function groupOf(n: Need): NeedGroup {
  if (n.kind === "plan" || n.kind === "referral") return "approve";
  if (n.kind === "question" || n.kind === "waiting") return "answer";
  if (n.kind === "land" || n.kind === "branch" || (n.kind === "pr" && n.id.endsWith(":ready"))) return "merge";
  return "stuck";
}

export interface Pending {
  total: number;
  groups: Record<NeedGroup, number>;
  /** When the longest-waiting of them began to wait, when known. */
  oldest?: number;
}

export function pending(list: Need[]): Pending {
  const groups: Record<NeedGroup, number> = { approve: 0, answer: 0, stuck: 0, merge: 0 };
  for (const n of list) groups[groupOf(n)]++;
  const times = list.flatMap((n) => (n.since ? [n.since] : []));
  return { total: list.length, groups, ...(times.length ? { oldest: Math.min(...times) } : {}) };
}

/** Why a reminder is due: the count reached a threshold, or something waited too long. */
export type ReminderReason = { kind: "count"; count: number; threshold: number } | { kind: "stale"; hours: number };

export interface Reminder {
  /** Whether the user should be reminded now, by the reasons; false in the quiet hours. */
  due: boolean;
  reasons: ReminderReason[];
  /** Inside the quiet hours. */
  quiet: boolean;
  /** What the page shows: a banner, when it is due and the banner is on. */
  banner: boolean;
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Whether `now`, on this computer's clock, is inside the quiet hours (which may run past midnight). */
export function inQuiet(quiet: ReminderSettings["quiet"], now: number): boolean {
  if (!quiet) return false;
  const d = new Date(now), m = d.getHours() * 60 + d.getMinutes(), from = minutesOf(quiet.from), to = minutesOf(quiet.to);
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/** Whether what waits calls for a reminder now, and why. It is the same however often it is asked. */
export function reminder(p: Pending, r: ReminderSettings, now = Date.now()): Reminder {
  const reasons: ReminderReason[] = [];
  const reached = r.thresholds.filter((t) => p.total >= t);
  if (reached.length) reasons.push({ kind: "count", count: p.total, threshold: Math.max(...reached) });
  if (r.staleHours > 0 && p.oldest !== undefined && now - p.oldest >= r.staleHours * 3_600_000) reasons.push({ kind: "stale", hours: Math.floor((now - p.oldest) / 3_600_000) });
  const quiet = inQuiet(r.quiet, now), due = reasons.length > 0 && !quiet;
  return { due, reasons, quiet, banner: due && r.banner };
}

/** Said to the user, in their language. */
export function reminderText(p: Pending, rem: Reminder, zh = false): string {
  const parts = rem.reasons.map((x) => x.kind === "count"
    ? (zh ? `有 ${x.count} 件在等你處理` : `${x.count} things wait on you`)
    : (zh ? `有一件已經等了 ${x.hours} 小時` : `one has waited ${x.hours} hours`));
  const g = p.groups;
  const split = zh
    ? `待核准 ${g.approve}、待回答 ${g.answer}、卡住 ${g.stuck}、待合併 ${g.merge}`
    : `to approve ${g.approve}, to answer ${g.answer}, stuck ${g.stuck}, to merge ${g.merge}`;
  return zh ? `${parts.join("；")}（${split}）` : `${parts.join("; ")} (${split})`;
}

/**
 * The reminders that are sent (a macOS notification): when one is due, but the same count at
 * most once in `repeatHours`. What was last sent is kept here, in memory.
 */
export class Reminders {
  last?: { count: number; at: number };
  /** The reminder to send now, or nothing. */
  next(p: Pending, r: ReminderSettings, now = Date.now()): Reminder | undefined {
    const rem = reminder(p, r, now);
    if (!rem.due) return undefined;
    if (this.last && this.last.count === p.total && now - this.last.at < r.repeatHours * 3_600_000) return undefined;
    this.last = { count: p.total, at: now };
    return rem;
  }
}

/** What a page shows of it: the count, the four kinds, and whether to show the banner and why. */
export function pendingView(hub: Hub, now = Date.now()): Pending & { reminder: Reminder } {
  const p = pending(needs(hub, now));
  return { ...p, reminder: reminder(p, hub.settings.reminders, now) };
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
    if (hub.resolvingPlanOf(ref)) throw new Error(`its team is resolving conflicts on this plan already`);
    if (need.options.includes("resolve") && /^(resolve|解衝突)$/.test(t)) hub.resolvePlanConflict(ref);
    else if (need.options.includes("resolve") && !LAND.includes(t)) throw new Error(`answer "resolve" to ask the team to resolve the conflicts before landing`);
    // The gate ran on an older commit: "land" (a panel that still offers it) gets the guard's reason, said and logged by landPlan.
    else if (need.options.includes("rerun gate") && t === "rerun gate") hub.rerunGate(ref);
    else if (need.options.includes("rerun gate") && !LAND.includes(t)) throw new Error(`answer "rerun gate" to run the gate on the branch as it is now; it can land once that passes`);
    else if (t === "open pr" || t === "pr") hub.openPr(ref);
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
    // Anything else is the user's own words on it: the plan's lead gets them and acts.
    else hub.sayOnStuckPlan(planId, text);
  } else if (need.kind === "referral") {
    const t = text.trim(), pass = APPROVE.includes(t.toLowerCase());
    await hub.resolveReferral(ref, pass, pass ? undefined : t.replace(/^(reject|rejected|退回|不要|no)\s*[:：,，]?\s*/i, ""));
  } else if (need.kind === "refused") {
    const t = text.trim();
    hub.allowRefused(ref, /^(allow|允許|放行|yes|ok|好)$/i.test(t) ? undefined : t.split("\n"));
  } else if (need.kind === "branch") {
    const t = text.trim().toLowerCase(), { root, branch } = need.branch!, has = (o: string) => need.options.includes(o);
    if (has("resolve") && /^(resolve|解衝突)$/.test(t)) hub.resolveBranch(root, branch);
    else if (has("judge") && /^(judge|判斷|請團隊判斷)$/.test(t)) hub.judgeBranch(root, branch);
    else if (has("delete branch") && /^(delete branch|delete|刪除|刪除分支)$/.test(t)) hub.deleteBranch(root, branch);
    else if (has("land") && LAND.includes(t)) hub.landBranch(root, branch);
    else if (has("land anyway") && /^(land anyway|照樣合併|仍要合併)$/.test(t)) hub.landBranch(root, branch, true);
    else if (has("send back") && /^(send back|退回)$/.test(t)) hub.sendBackBranch(root, branch);
    else if (has("recheck") && /^(recheck|重新驗收|重新檢查)$/.test(t)) hub.recheckBranch(root, branch);
    else if (/^(check|驗證指令|檢查指令)\s*[:：]/i.test(text.trim())) hub.setCheckCommand(root, text.trim().replace(/^(check|驗證指令|檢查指令)\s*[:：]\s*/i, ""));
    else if (!need.options.length) throw new Error("its team has it: the card has its buttons again when they are done");
    else throw new Error(`answer ${need.options.map((o) => `"${o}"`).join(", ")}, or dismiss it`);
  } else if (need.kind === "doc") {
    const { root, path } = need.doc!, t = text.trim();
    if (!/^(seen|看過|看完|ok|好)$/i.test(t)) hub.commentDoc(root, path, t);
    hub.docs.seen(root, path);
  } else if (need.kind === "setup") {
    throw new Error("give the office its projects in its settings: there is nothing to answer here");
  } else if (need.kind === "held") {
    throw new Error("change the limit or switch the platform on in the settings, or dismiss this: there is nothing to answer here");
  } else if (need.kind === "waiting") {
    if (!need.options.length) throw new Error("answer it in the agent's own terminal: the office read no choice off its screen");
    await hub.pressChoice(ref.slice(0, ref.lastIndexOf(":")), text);
  } else {
    await hub.reply(ref, text, "user");
  }
}

/** How long work may wait behind a limit on how much runs at once before the user hears of it (a platform switched off: at once). */
export const HELD_ALERT_MIN = 30;

/** What a held card says: whose work, why it does not start, for how long, and the setting that lets it go. */
export function heldCard(who: string, platform: Employee["platform"], task: string, hold: Hold, minutes: number, zh = false): string {
  const label = PLATFORM_LABEL[platform];
  if (hold.why === "off") return zh
    ? `${who} 有工作在排隊（「${task}」），但 ${label} 在設定裡被關掉了，所以不會開始，已經等了 ${minutes} 分鐘。在設定裡打開 ${label}，或把這件工作交給別人。`
    : `${who} has work queued ("${task}"), but ${label} is switched off in the settings, so it will not start; it has waited ${minutes} min. Switch ${label} on in the settings, or give the work to someone else.`;
  const which = zh
    ? { office: `整個辦公室同時最多 ${hold.limit} 個`, platform: `${label} 同時最多 ${hold.limit} 個`, share: `這間辦公室同時最多 ${hold.limit} 個` }[hold.why]
    : { office: `at most ${hold.limit} at once in the whole office`, platform: `at most ${hold.limit} at once on ${label}`, share: `at most ${hold.limit} at once for this office` }[hold.why];
  return zh
    ? `${who} 的工作（「${task}」）已經排隊 ${minutes} 分鐘，因為同時進行的工作到了上限（${which}）。等前面的做完它就會開始；不想等的話，在設定裡調高上限。`
    : `${who}'s work ("${task}") has been queued for ${minutes} min because a limit on how much runs at once is reached (${which}). It starts when work ahead of it ends; raise the limit in the settings not to wait.`;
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
    const accept = [...(i.accept ?? []).map((a) => `    ✓ ${a}`), ...(i.verify ? [`    $ ${i.verify}`] : []), ...(i.uses?.length ? [zh ? `    ⇄ 獨占：${i.uses.join("、")}` : `    ⇄ alone on: ${i.uses.join(", ")}`] : [])].join("\n");
    return `• ${i.id}${i.kind === "check" ? (zh ? " [驗收]" : " [check]") : ""} → ${names(i.to)}: ${i.title}${deps}${accept ? `\n${accept}` : ""}`;
  });
  if (zh) return clip([
    `Atrium：要核准計畫「${plan.title}」嗎？`,
    ``,
    ...items,
    ``,
    ...(plan.items.some((i) => i.verify) ? [`開頭是 $ 的是指令，辦公室會用你的權限對該項目的結果執行：指令結束碼為 0，該項目才算完成。`] : []),
    plan.gate ? `關卡（辦公室用你的權限對整體結果執行）：${plan.gate}` : `沒有關卡指令：結果只憑同事自己的回報${plan.items.some((i) => i.verify) ? "和上面的指令" : ""}。`,
  ].join("\n"));
  return clip([
    `Atrium: approve plan "${plan.title}"?`,
    ``,
    ...items,
    ``,
    ...(plan.items.some((i) => i.verify) ? [`Lines with $ are commands the office runs itself on that item's result, with your permissions: an item is done only if its command exits 0.`] : []),
    plan.gate ? `Gate (the office runs it on the whole result, with your permissions): ${plan.gate}` : `No gate command: the result rests on the workers' own reports${plan.items.some((i) => i.verify) ? " and the commands above" : ""}.`,
    ``,
    `Answer "approve", or "gate: <command>" to approve with another gate ("gate: none" for none), or anything else to send it back with that as the reason.`,
  ].join("\n"));
}

/** How the title of a stuck plan's card begins (Chinese, English) when its manager is putting it right, and when it is the user's to decide. waiting.ts and the page (web/need-model.js) tell the two apart by it. */
export const STUCK_MANAGER = ["計畫卡住，等負責人處理：", "Stuck, with its manager: "] as const;
export const STUCK_YOURS = ["計畫卡住，等你決定：", "Stuck, yours to decide: "] as const;

/**
 * Whether a stuck plan waits on its manager and not on the user: an item of it failed (not its gate: whether a result
 * that does not pass is taken anyway is the user's), it has a manager, they have asked the user nothing that is still
 * open, and they are at it: a task of theirs runs or waits, or one they gave out by hand does (a fix, after which they
 * retry the item). A manager who was told and then stopped leaves it with the user; so does whatever cannot be told.
 */
export function stuckWithManager(plan: Plan, manager: Pick<Employee, "id"> | undefined, tasks: Pick<Task, "assigneeId" | "createdBy" | "status" | "planId">[], questions: Pick<Question, "employeeId" | "forManager">[]): boolean {
  if (!manager || plan.gateRun?.status === "failed" || !plan.items.some((i) => i.status === "failed")) return false;
  if (questions.some((q) => q.employeeId === manager.id && !q.forManager)) return false;
  return tasks.some((t) => (t.status === "queued" || t.status === "running") && (t.assigneeId === manager.id || (t.createdBy === manager.id && !t.planId)));
}

export function stuckCard(plan: Plan, zh = false, withManager = false): string {
  const failed = plan.items.filter((i) => i.status === "failed");
  const gate = plan.gateRun?.status === "failed" ? plan.gateRun : undefined;
  if (withManager) return clip((zh ? [
    `Atrium：計畫「${plan.title}」卡住了，等負責人處理；目前什麼都不能合併。`,
    ...failed.map((i) => `• ${i.id}（${i.to}）失敗：${(i.summary ?? "沒有說明原因").split("\n")[0].slice(0, 240)}`),
    ``,
    `負責人已經收到通知，正在處理：這張卡讓你知道，不用你做什麼。審查頁可以看做了什麼、為什麼失敗。`,
  ] : [
    `Atrium: plan "${plan.title}" is stuck and with its manager; nothing of it can be landed.`,
    ...failed.map((i) => `• ${i.id} (${i.to}) failed: ${(i.summary ?? "no reason given").split("\n")[0].slice(0, 240)}`),
    ``,
    `The manager has been told and is on it: this is for you to know, there is nothing you have to do. Review shows what was done and why it failed.`,
    `Answer "cancel plan" to stop it, or say in your own words what the manager should do with it; no answer is needed.`,
  ]).join("\n"));
  if (zh) return clip([
    `Atrium：計畫「${plan.title}」卡住了，等你決定；目前什麼都不能合併。`,
    ...failed.map((i) => `• ${i.id}（${i.to}）失敗：${(i.summary ?? "沒有說明原因").split("\n")[0].slice(0, 240)}`),
    ...(gate ? [`• 關卡 \`${gate.command}\` 失敗：${(gate.results.at(-1)?.output ?? "").trim().split("\n").slice(-3).join(" / ").slice(0, 300) || "沒有輸出"}`] : []),
    ``,
    `負責人已經收到通知，可能已經在處理。審查頁可以看做了什麼、為什麼失敗，也可以從那裡附上意見把項目退回。`,
  ].join("\n"));
  return clip([
    `Atrium: plan "${plan.title}" is stuck and yours to decide; nothing of it can be landed.`,
    ...failed.map((i) => `• ${i.id} (${i.to}) failed: ${(i.summary ?? "no reason given").split("\n")[0].slice(0, 240)}`),
    ...(gate ? [`• The gate \`${gate.command}\` failed: ${(gate.results.at(-1)?.output ?? "").trim().split("\n").slice(-3).join(" / ").slice(0, 300) || "no output"}`] : []),
    ``,
    `The manager has been told and may already be on it. Review shows what was done and why it failed; from there an item can be sent back with your comments.`,
    gate ? `Answer "rerun gate" (or "gate: <command>" to run another one), or "cancel plan". Anything else goes to the manager as your word on what to do with it.` : `Answer "cancel plan" to stop it, say in your own words what the manager should do with it, or dismiss this and leave it to the manager.`,
  ].join("\n"));
}

/**
 * Why the office stopped following a pull request by itself, as a sentence in the card's language. The hub keeps a code
 * (`no_item`, `sent_back:<times>`, `push_failed:<what git said>`); a plan kept before that holds the English sentence
 * itself, which is shown as it is.
 */
export function prStuck(stuck: string, zh = false): string {
  const sent = /^sent_back:(\d{1,6})$/.exec(stuck);
  if (sent) return zh ? `辦公室為這個 PR 把工作退回了 ${sent[1]} 次，檢查還是沒有全過。` : `the office sent work back ${sent[1]} times for this pull request and it is still not green`;
  if (stuck === "no_item") return zh ? "沒有已經做完的項目可以把這些問題退回去。" : "there is no finished work item to send the findings back to";
  if (stuck.startsWith("push_failed:")) { const said = stuck.slice("push_failed:".length); return zh ? `修好的結果推送不上去（git 說：${said}）` : `the fixed result could not be pushed: ${said}`; }
  return stuck;
}
const CHECKS_ZH = { passing: "通過", failing: "沒過", pending: "還在跑", none: "沒有設定" };
const REVIEW_ZH = { approved: "已核准", changes_requested: "要求修改", none: "還沒有人看" };

export function prCard(plan: Plan, ready: boolean, zh = false): string {
  const pr = plan.pr!;
  if (zh) return clip(ready ? [
    `Atrium：「${plan.title}」的 PR 準備好了。`,
    pr.url,
    `檢查：${pr.checks === "none" ? "沒有設定" : "通過"}。審查：${pr.review === "approved" ? "已核准" : "沒有人反對"}。可以乾淨合併。${pr.fixes ? `過程中辦公室修了 ${pr.fixes} 次。` : ""}`,
  ].join("\n") : [
    `Atrium：「${plan.title}」的 PR 沒辦法自己走完。`,
    pr.url,
    prStuck(pr.stuck!, true),
    `檢查：${CHECKS_ZH[pr.checks] ?? pr.checks}。審查：${REVIEW_ZH[pr.review] ?? pr.review}。${pr.mergeable === false ? "它和基底分支有衝突。" : ""}`,
    `到 GitHub 上看，或從審查頁把項目退回並說明要怎麼做。`,
  ].join("\n"));
  return clip(ready ? [
    `Atrium: the pull request for "${plan.title}" is ready.`,
    pr.url,
    `Checks: ${pr.checks === "none" ? "none are set up" : "passing"}. Review: ${pr.review === "approved" ? "approved" : "nobody objected"}. It merges cleanly.${pr.fixes ? ` The office fixed it ${pr.fixes} time(s) on the way.` : ""}`,
    `Answer "merge" to merge it on GitHub, or merge it there yourself.`,
  ].join("\n") : [
    `Atrium: the pull request for "${plan.title}" is not getting there by itself.`,
    pr.url,
    prStuck(pr.stuck!),
    `Checks: ${pr.checks}. Review: ${pr.review.replace("_", " ")}. ${pr.mergeable === false ? "It conflicts with its base." : ""}`,
    `Look at it on GitHub, or send an item back from the review page with what to do.`,
  ].join("\n"));
}

/** A finished plan whose conflicts are currently being resolved by a team. */
export function resolvingPlanCard(plan: Plan, by: string, clashes: { repo: string; files: string[] }[], zh = false): string {
  const files = clashes.flatMap((c) => c.files).join(zh ? "、" : ", ");
  if (zh) return clip([
    `Atrium：${by} 正在幫計畫「${plan.title}」（分支 ${plan.branch}）整合你的專案資料夾現在的內容並解決衝突${files ? `（${files}）` : ""}。`,
    `完成後會自動重跑關卡（若有設定）或回到可合併狀態。在那之前，你的專案資料夾沒有任何改變。`,
  ].join("\n"));
  return clip([
    `Atrium: ${by} is merging the current checkout into plan "${plan.title}" (branch ${plan.branch}) and resolving conflicts${files ? ` (${files})` : ""}.`,
    `Once done, the gate will rerun automatically (if configured) or the plan will return to landable. Until then, nothing in your checkout has changed.`,
  ].join("\n"));
}

/** A finished plan whose branch conflicts with the current checkout: names the files and offers resolve. */
export function conflictPlanCard(plan: Plan, clashes: { repo: string; files: string[] }[], zh = false): string {
  const list = clashes.map((c) => zh ? `• ${nameOf(c.repo)}：${c.files.join("、")}` : `• ${c.repo}: ${c.files.join(", ")}`);
  if (zh) return clip([
    `Atrium：計畫「${plan.title}」（分支 ${plan.branch}）和你的專案資料夾現在的內容有衝突，現在無法直接合併。`,
    `衝突的檔案：`,
    ...list,
    `按「解衝突」派給團隊整合你的專案資料夾現在的內容並解決衝突，完成後會自動接續重跑關卡（若有設定）。在那之前，你的專案資料夾沒有任何改變。`,
  ].join("\n"));
  return clip([
    `Atrium: plan "${plan.title}" (branch ${plan.branch}) conflicts with what your checkout has now and cannot be landed yet.`,
    `Conflicting files:`,
    ...list,
    `Answer "resolve" to ask its team to merge the current checkout into the branch and resolve the conflicts; once done, the gate will rerun automatically (if configured). Until then, nothing in your checkout has changed.`,
  ].join("\n"));
}

/** A finished plan whose branch moved after its gate passed: why it cannot land yet, and the way to it. */
export function outdatedLandCard(plan: Plan, why: string, zh = false): string {
  if (zh) return clip([`Atrium：計畫「${plan.title}」做完了，但現在還不能合併。`, why, `關卡：${plan.gate}`, `按「重跑關卡」讓辦公室在分支現在的樣子上重跑關卡。在那之前，你的專案資料夾沒有任何改變。`].join("\n"));
  return clip([`Atrium: plan "${plan.title}" is done, but it cannot be landed yet.`, why.charAt(0).toUpperCase() + why.slice(1), `Gate: ${plan.gate}`, `Answer "rerun gate" to have the office run it on the branch as it is now. Until then, nothing in your checkout has changed.`].join("\n"));
}

/** A finished plan with nothing to land: why, and what to do about it. */
export function emptyLandCard(plan: Plan, why: string, zh = false): string {
  if (zh) return clip([`Atrium：計畫「${plan.title}」完成了，但不能合併。`, why, `在那之前，你的專案資料夾什麼都沒有改變。`].join("\n"));
  return clip([`Atrium: plan "${plan.title}" is done, but it cannot be landed.`, why.charAt(0).toUpperCase() + why.slice(1), `Until then, nothing in your checkout has changed.`].join("\n"));
}

/** A finished plan whose changes are in its folders already under other commits (review.ts contentThere): told, and how to be rid of the card. */
export function thereCard(plan: Plan, why: string, zh = false): string {
  if (zh) return clip([`Atrium：計畫「${plan.title}」完成了，它的改動看起來已經在你的專案資料夾裡。`, why, `不用再處理的話，把這張卡收掉就好；分支 ${plan.branch} 會留著。`].join("\n"));
  return clip([`Atrium: plan "${plan.title}" is done, and what it changed seems to be in your checkout already.`, why.charAt(0).toUpperCase() + why.slice(1), `If nothing is left to do, put this card aside; the branch ${plan.branch} stays.`].join("\n"));
}

/** A plan merged on GitHub as a pull request that the folder here does not hold yet. */
export function notPulledCard(plan: Plan, zh = false): string {
  const pr = plan.pr!;
  if (zh) return clip([`Atrium：「${plan.title}」的 PR 已經在 GitHub 合併，你的專案資料夾（${nameOf(pr.repo)}）還沒拉下來。`, pr.url, `在專案資料夾裡 git pull 之後，這張卡會自己消失。在那之前，你的專案資料夾裡沒有這個計畫的改動。`].join("\n"));
  return clip([`Atrium: the pull request for "${plan.title}" is merged on GitHub, and your checkout of ${pr.repo} has not pulled it yet.`, pr.url, `This card goes by itself once you git pull there. Until then your checkout does not hold what the plan changed.`].join("\n"));
}

/** `there`: the repositories (of those left) whose folder holds everything the branch has already: said when others are still to be merged. */
export function landCard(plan: Plan, pr = false, zh = false, there: string[] = []): string {
  const left = (plan.repos ?? []).filter((root) => !plan.landed?.commits[root] && !there.includes(root));
  const part = there.length && left.length;
  if (zh) return clip([
    `Atrium：計畫「${plan.title}」完成了${plan.gateRun?.status === "passed" ? "，也通過了關卡" : ""}。`,
    `成果在專案 ${plan.repos?.map(nameOf).join("、")} 的分支 ${plan.branch} 上，還沒進你的專案資料夾。`,
    ...(part ? [`其中專案 ${there.map(nameOf).join("、")} 已經有這些改動了；還沒合併的是 ${left.map(nameOf).join("、")}。`] : []),
    `審查頁會把每個項目改了什麼和它的證明並排顯示；也可以從那裡附上意見把項目退回。`,
    ...(pr ? [`也可以不直接合併，改成推送分支並開 PR（之後辦公室會跟著它走完檢查和審查）。`] : []),
  ].join("\n"));
  return clip([
    `Atrium: plan "${plan.title}" is done${plan.gateRun?.status === "passed" ? " and passed its gate" : ""}.`,
    `Its work is on branch ${plan.branch} in ${plan.repos?.join(", ")}, not yet in your checkout.`,
    ...(part ? [`${there.join(", ")} ${there.length === 1 ? "has" : "have"} it already; still to land: ${left.join(", ")}.`] : []),
    `Review shows what each item changed beside the proof for it; from there an item can be sent back with your comments.`,
    `Answer "land" to merge it into the checkout now${pr ? `, "open pr" to push the branch and open a pull request instead (the office then follows it through checks and review)` : ""}, or dismiss this to leave it on the branch.`,
  ].join("\n"));
}
