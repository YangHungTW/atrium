// A plan's whole change, read line by line in /app: what each item changed, what proves it, and
// comments put on lines, which go back to the worker with the item. The data is GET /api/review/<id>.
// The comments are kept in this browser until sent, in the same place as the /review page keeps them.

import { h, enterToSend } from "./dom.js";
import { md } from "./md.js";
import { st, loading } from "./focus.js";

const read = (key, other) => { try { return JSON.parse(localStorage.getItem(key)) || other; } catch { return other; } };
const keep = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
const PREFS = "atrium-review-prefs";

/** One line of a difference, named so that a comment finds it again. */
export const keyOf = (itemId, path, l) => [itemId, path, l.t === "-" ? "old" : "new", l.t === "-" ? l.o : l.n].join("|");
/** The lines of a hunk side by side: a run of removed lines beside the added ones that follow it. */
export function paired(lines) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const dels = [], adds = [];
    while (lines[i]?.t === "-") dels.push(lines[i++]);
    while (lines[i]?.t === "+") adds.push(lines[i++]);
    if (dels.length || adds.length) for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push([dels[k], adds[k]]);
    else out.push([lines[i], lines[i++]]);
  }
  return out;
}
/** What goes back to the worker: the note, then each comment with its file, line and code. */
export function backText(note, comments) {
  const lines = comments.map((c) => `- ${c.path}:${c.line}${c.side === "old" ? " (removed line)" : ""}: ${c.text.trim()}\n    > ${c.code.trim().slice(0, 200)}`);
  return [note.trim(), lines.length ? `Comments on lines:\n${lines.join("\n")}` : ""].filter(Boolean).join("\n\n");
}

const HISTORY = { verify_failed: "office 跑的指令沒過", check_failed: "檢查沒過", item_failed: "項目失敗", gate_failed: "關卡沒過", conflict: "和其他工作衝突", sent_back: "你退回過", pr_failed: "PR 有問題" };
const RAN = (r) => (!r ? st("還沒跑") : r.status === "running" ? st("在跑") : r.timedOut ? st("超過時限被停掉", "bad") : r.exitCode === null ? st("跑不起來", "bad") : st(r.exitCode === 0 ? "通過" : `失敗（exit ${r.exitCode}）`, r.exitCode === 0 ? "ok" : "bad"));
const output = (label, text) => (text ? h("details", { class: "out" }, h("summary", {}, label), h("pre", {}, text)) : null);
/** Why a file is to be read first (flagsOf in review.ts). */
export const FLAG = { "test removed": "刪掉了測試", tests: "測試", ci: "CI 設定", dependencies: "套件", build: "建置設定", migration: "資料庫變更", secrets: "密鑰", sensitive: "登入、權限或付款", "agent rules": "給 agent 的規則" };
const FILE_ST = { added: "新檔案", deleted: "刪掉了", renamed: "改名" };

/** `planAct(path, body, said)` posts and reads the review again; `reread()` only reads it. */
export function diffUi({ S, render, planAct, reread, closeBtn, openPlan }) {
  const commentsOf = (id) => read(`atrium-review-${id}`, {});

  function table(file, itemId, can, f) {
    const split = read(PREFS, {}).split && innerWidth > 900, all = commentsOf(f.id), span = split ? 4 : 3;
    const t = h("table", { class: "diff" }, h("colgroup", {}, (split ? [1, 0, 1, 0] : [1, 1, 0]).map((ln) => h("col", ln ? { class: "ln" } : {}))));
    const cls = (l) => (!l ? "none" : l.t === "+" ? "add" : l.t === "-" ? "del" : "");
    const comment = (tr, l, focus) => {
      const k = keyOf(itemId, file.path, l);
      if ([...t.querySelectorAll("tr.comment")].some((x) => x.dataset.k === k)) return;
      const box = h("textarea", { rows: 2, placeholder: "這一行要改什麼？退回時會一起送給做的人", "aria-label": `${file.path} 第 ${l.t === "-" ? l.o : l.n} 行的留言` });
      box.value = all[k]?.text ?? "";
      box.addEventListener("input", () => {
        const now = commentsOf(f.id);
        if (box.value.trim()) now[k] = { item: itemId, path: file.path, side: l.t === "-" ? "old" : "new", line: l.t === "-" ? l.o : l.n, code: l.s, text: box.value }; else delete now[k];
        keep(`atrium-review-${f.id}`, now); count(f.id);
      });
      const row = h("tr", { class: "comment" }, h("td", { colspan: span }, box));
      row.dataset.k = k; tr.after(row);
      if (focus) box.focus();
    };
    const num = (l, n, tr) => h("td", { class: `ln ${cls(l)}` }, can && l && n != null ? h("button", { type: "button", "aria-label": `在第 ${n} 行留言`, onclick: () => comment(tr, l, true) }, n) : n ?? "");
    const code = (l) => h("td", { class: `code ${cls(l)}` }, l?.s ?? "");
    const later = [];
    for (const hunk of file.hunks) {
      t.append(h("tr", { class: "hunk" }, h("td", { colspan: span }, `⋯ ${hunk.head || ""}`)));
      for (const [a, b] of split ? paired(hunk.lines) : hunk.lines.map((l) => [l, l])) {
        const row = h("tr", {});
        row.append(...(split ? [num(a, a?.o, row), code(a), num(b, b?.n, row), code(b)] : [num(a, a.o, row), num(a, a.n, row), code(a)]));
        t.append(row);
        for (const l of new Set([a, b])) if (can && l && all[keyOf(itemId, file.path, l)]) later.push([row, l]);
      }
    }
    for (const [row, l] of later) comment(row, l, false);
    return t;
  }

  function fileBlock(file, itemId, can, f, openFirst) {
    const key = `${itemId ?? "all"}|${file.path}`, body = h("div", { class: "scroll" });
    const draw = () => {
      if (body.childNodes.length) return;
      body.append(file.binary ? h("div", { class: "note" }, "二進位檔，沒有內容可以看") : !file.hunks.length ? h("div", { class: "note" }, file.status === "renamed" ? "只改了名字，內容一樣" : "沒有文字改動") : table(file, itemId, can, f));
      if (file.cut) body.append(h("div", { class: "note bad" }, "這個檔案的改動太長，後面的沒有列出來，要在 git 裡看"));
    };
    const open = f.files.get(key) ?? openFirst;
    const el = h("details", { class: "dfile", open, "data-file": key, ontoggle: () => { f.files.set(key, el.open); if (el.open) draw(); } },
      h("summary", {}, h("span", { class: "path" }, file.from ? `${file.from} → ${file.path}` : file.path), FILE_ST[file.status] ? st(FILE_ST[file.status], file.status === "deleted" ? "bad" : "") : null,
        file.flags.map((x) => st(FLAG[x] ?? x, x === "test removed" || x === "secrets" ? "bad" : "")), h("span", { class: "plus" }, `+${file.add}`), h("span", { class: "minus" }, `−${file.del}`)), body);
    if (open) draw();
    return el;
  }
  /** Small changes are open at once; of a large one, only what asks to be looked at. */
  const filesOf = (files, itemId, can, f) => { const lines = files.reduce((n, x) => n + x.add + x.del, 0); return files.map((x) => fileBlock(x, itemId, can, f, lines <= 1500 || (x.flags.length > 0 && x.add + x.del <= 600))); };

  const mine = (planId, itemId) => Object.entries(commentsOf(planId)).filter(([, c]) => c.item === itemId);
  function count(planId) { for (const el of document.querySelectorAll("[data-comments]")) { const n = mine(planId, el.dataset.comments).length; el.textContent = n ? `會一起送出 ${n} 則行內留言` : "點行號可以在那一行留言"; } }

  function itemCard(i, f) {
    const note = h("textarea", { rows: 2, placeholder: `要 ${i.to} 改什麼…`, "aria-label": `退回 ${i.id} 的說明` });
    note.value = f.notes.get(i.id) ?? ""; note.addEventListener("input", () => f.notes.set(i.id, note.value));
    const send = async () => {
      const own = mine(f.id, i.id), text = backText(note.value, own.map(([, c]) => c));
      if (!text) return note.focus();
      if (!await planAct("/api/revise", { planId: f.id, itemId: i.id, note: text }, `#${i.id} 退回給 ${i.to} 了`)) return;
      const left = commentsOf(f.id); for (const [k] of own) delete left[k];
      keep(`atrium-review-${f.id}`, left); f.notes.delete(i.id); render();
    };
    // A note of several lines: Enter starts a new one, Cmd/Ctrl+Enter sends it back.
    enterToSend(note, send, { multiline: true });
    const n = mine(f.id, i.id).length, proved = i.proof.command || i.proof.check;
    return h("section", { class: "conn", id: `item-${i.id}` },
      h("h3", {}, `#${i.id} ${i.title}`, i.kind !== "work" ? st("檢查") : i.status !== "done" ? st(ITEM[i.status] ?? i.status, i.status === "failed" ? "bad" : "") : st(proved ? "有證明" : "只有做的人自己說好了", proved ? "ok" : "bad")),
      h("div", { class: "note" }, `${i.to}${i.dependsOn.length ? ` · 接在 #${i.dependsOn.join("、#")} 後面` : ""}`),
      i.accept.length ? h("div", {}, h("div", { class: "sec" }, "驗收條件"), h("ul", {}, i.accept.map((a) => h("li", {}, a)))) : null,
      i.verify ? h("div", {}, h("div", { class: "line" }, h("code", {}, `$ ${i.verify}`), RAN(i.verifyRun)), output("輸出（最後幾行）", i.verifyRun?.output)) : null,
      i.checks.map((c) => h("div", {}, h("div", { class: "line" }, `#${c.id} ${c.to} 的檢查`, st(c.status === "done" ? "通過" : ITEM[c.status] ?? c.status, c.status === "done" ? "ok" : c.status === "failed" ? "bad" : "")), c.summary ? h("details", { class: "out" }, h("summary", {}, "檢查的人怎麼說"), md(c.summary)) : null)),
      i.summary ? h("details", { class: "out" }, h("summary", {}, i.kind === "check" ? "結論" : "做的人的回報"), md(i.summary)) : null,
      i.rounds.map((r, k) => [i.rounds.length > 1 || r.pending ? h("div", { class: "note" }, r.pending ? "還沒合進計畫的分支" : `第 ${k + 1} 輪${k ? "（退回後）" : ""}`) : null, filesOf(r.files, i.id, i.canRevise, f)]),
      i.kind === "work" && !i.rounds.some((r) => r.files.length) ? h("div", { class: "note" }, "沒有改到檔案，或還沒有紀錄") : null,
      i.canRevise ? h("div", { class: "line" }, note, h("button", { class: "btn sm", disabled: !!S.busy, onclick: send }, "退回"), h("span", { class: "note", "data-comments": i.id }, n ? `會一起送出 ${n} 則行內留言` : "點行號可以在那一行留言")) : null);
  }
  const ITEM = { running: "進行中", queued: "排隊中", planned: "還沒開始", failed: "失敗", blocked: "卡住", cancelled: "取消" };

  function view(f) {
    f.files ??= new Map(); f.notes ??= new Map(); f.by ??= "items";
    const v = f.review, top = (title, ...meta) => h("div", { class: "planhead" }, h("h2", {}, title), closeBtn(), h("div", { class: "meta" }, ...meta));
    if (!v) return [top("完整改動"), loading("讀取改動中…")];
    if (v.error) return [top(v.error)];
    const p = v.plan, t = v.totals, landed = !!p.landed?.at, g = p.gateRun, prefs = read(PREFS, {});
    const pick = (on, label, run) => h("button", { class: on ? "on" : "", "aria-pressed": String(on), onclick: run }, label);
    const flagged = (f.by === "items" ? v.items.flatMap((i) => i.rounds.flatMap((r) => r.files.map((x) => [i.id, x]))) : v.whole.flatMap((w) => w.files.map((x) => [null, x]))).filter(([, x]) => x.flags.length);
    const to = (id, x) => { const el = document.querySelector(`[data-file="${CSS.escape(`${id ?? "all"}|${x.path}`)}"]`); if (el) { el.open = true; el.scrollIntoView({ block: "start" }); } };
    const conflictFiles = [...new Set([...(v.conflicts ?? []).flatMap((c) => c.files ?? []), ...v.whole.flatMap((w) => w.conflicts ?? [])])];
    const hasClash = conflictFiles.length > 0 || v.whole.some((w) => !w.clean);
    const resolvePlan = () => planAct("/api/resolve", { planId: p.id }, "已派團隊解衝突，解完後會自動接續重跑關卡");
    return [
      top(p.title, h("button", { class: "btn sm", onclick: () => openPlan(p.id) }, "回到計畫"), h("span", {}, `${t.files} 個檔案`), h("span", { class: "plus" }, `+${t.add}`), h("span", { class: "minus" }, `−${t.del}`),
        h("div", { class: "chatfilter" }, pick(f.by === "items", "照項目", () => { f.by = "items"; render(); }), pick(f.by === "whole", landed ? "已合併的內容" : "會合併的內容", () => { f.by = "whole"; render(); })),
        innerWidth > 900 ? h("div", { class: "chatfilter" }, pick(!prefs.split, "上下", () => { keep(PREFS, { ...prefs, split: false }); render(); }), pick(!!prefs.split, "左右對照", () => { keep(PREFS, { ...prefs, split: true }); render(); })) : null),
      h("div", { class: "planview" },
        f.stale ? h("div", { class: "banner" }, "計畫有新的進展，這裡是之前的內容。", h("button", { class: "btn sm", onclick: () => { f.stale = false; reread(); } }, "看最新的")) : null,
        v.resolving
          ? h("div", { class: "banner clash", role: "group", "aria-label": "衝突" },
              h("div", {}, `${v.resolving.by} 正在解衝突，完成後會自動接續重跑關卡或恢復可合併`),
              conflictFiles.length ? h("div", { class: "clash-files" }, `衝突檔案：${conflictFiles.join("、")}`) : null,
              h("div", { class: "clash-acts" }, h("button", { class: "btn sm", disabled: true }, "解衝突中…")))
          : hasClash
            ? h("div", { class: "banner clash", role: "group", "aria-label": "衝突" },
                h("div", {}, "與目前 checkout 有衝突，請先解衝突後再合併"),
                conflictFiles.length ? h("div", { class: "clash-files" }, `衝突檔案：${conflictFiles.join("、")}`) : null,
                v.canResolve ? h("div", { class: "clash-acts" }, h("button", { class: "btn sm primary", disabled: !!S.busy, onclick: resolvePlan }, "解衝突")) : null)
            : (v.landBlocked ? h("div", { class: "banner" }, v.landBlocked) : null),
        t.unproven ? h("div", { class: "banner" }, `${t.unproven} 個項目只有做的人自己說好了：沒有跑過指令，也沒有別人檢查，要自己看。`) : null,
        flagged.length ? h("section", { class: "conn" }, h("h3", {}, "先看這些"), flagged.map(([id, x]) => h("div", { class: "line" }, h("button", { class: "linkbtn", onclick: () => to(id, x) }, x.path), h("span", { class: "note" }, x.flags.map((y) => FLAG[y] ?? y).join("、"))))) : null,
        g || p.gate ? h("section", { class: "conn" }, h("h3", {}, "關卡", g ? st(g.status === "passed" ? "通過" : g.status === "failed" ? "沒過" : "在跑", g.status === "passed" ? "ok" : g.status === "failed" ? "bad" : "") : st("還沒跑")), h("code", {}, `$ ${g?.command ?? p.gate}`),
          (g?.results ?? []).map((r) => h("div", {}, h("div", { class: "line" }, h("span", { class: "note" }, r.dir || ""), RAN({ ...r, status: "ended" })), output("輸出（最後幾行）", r.output)))) : h("div", { class: "note" }, "這個計畫沒有關卡：沒有對整個結果跑過檢查。"),
        p.history?.length ? h("section", { class: "conn" }, h("h3", {}, "過程中發現的問題"), p.history.map((e) => h("div", { class: "note" }, `${HISTORY[e.what] ?? e.what}${e.item ? `（#${e.item}）` : ""}${e.text ? `：${e.text.split("\n")[0].slice(0, 240)}` : ""}`))) : null,
        f.by === "items" ? v.items.map((i) => itemCard(i, f))
          : v.whole.length ? v.whole.map((w) => h("section", { class: "conn" }, h("h3", {}, w.repo.split("/").pop()), w.files.length ? filesOf(w.files, null, false, f) : h("div", { class: "note" }, "和你的 checkout 沒有差別")))
          : h("div", { class: "note" }, landed ? "直接接上去的，沒有一次合併可以看；改用「照項目」。" : "這個計畫還沒有分支。")),
    ];
  }
  return { view };
}
