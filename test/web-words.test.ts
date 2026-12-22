// The words /app2 shows: one for each thing, as the glossary has them (docs/atrium/glossary.html, kept
// outside this repository). The files of src/hub/web/ are read as text; of each, only what is shown is
// looked at: its strings and the words of its templates that hold Chinese, without comments and import
// lines. None of them may hold a word the glossary no longer uses. What reads a word that comes from
// elsewhere (a tag of the board's model, a tool's name) is no word shown, and is not taken for one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "hub", "web");

/** Chinese words no longer used, wherever they stand in what is shown. 檢查 alone is none: to look at something is still said so. */
export const GONE = ["主管", "組長", "櫃台", "工作者", "職位", "排程", "連接", "忽略", "收掉", "閒置", "工作目錄", "合併前檢查", "檢查通過", "檢查沒過"];
/** English words no longer used inside a Chinese sentence: only right beside Chinese (a space between or none), never as part of a longer word. */
export const BESIDE = ["office", "agent", "terminal", "land", "gate", "lead", "checkout", "hub"];
/**
 * The program's own name for itself, shown to nobody: in a sentence it is Atrium (it cannot be reached, it must be started
 * again) or 辦公室 (what it does for the user). Found wherever it stands as a word in what holds Chinese, a value beside it or not.
 */
export const NOWHERE = ["hub"];

/** Chinese: its characters, and the punctuation written with them. */
const ZH = "\\u3000-\\u303f\\u3400-\\u9fff\\uff00-\\uffef";
const HAS_ZH = new RegExp(`[\\u3400-\\u9fff]`);
/** Where a template's own words are broken by a value: nothing stands beside anything across it. */
const GAP = "\u0000";

/**
 * What a file shows: every string and every template's words (a value in a template breaks them, and what is
 * written inside the value is read in its turn), without comments. A `/` that can begin no division is a
 * pattern's, and is passed over whole: a quote inside it opens no string.
 */
export function shown(source: string): string[] {
  const out: string[] = [];
  let at = 0, last = "";
  /** Code, up to the `}` that ends a template's value (`inValue`), or to the end. */
  const code = (inValue: boolean) => {
    for (let depth = 0; at < source.length;) {
      const c = source[at], next = source[at + 1];
      if (c === "/" && next === "/") { while (at < source.length && source[at] !== "\n") at++; continue; }
      if (c === "/" && next === "*") { const end = source.indexOf("*/", at + 2); at = end < 0 ? source.length : end + 2; continue; }
      if (c === '"' || c === "'") { out.push(quoted(c)); last = c; continue; }
      if (c === "`") { out.push(template()); last = c; continue; }
      if (c === "/" && (last === "" || "(,=:[!&|?{};+-*%<>~^\n".includes(last) || /\b(return|typeof|case|of|in)$/.test(source.slice(Math.max(0, at - 8), at).trimEnd()))) { pattern(); last = "/"; continue; }
      if (c === "{") depth++;
      if (c === "}") { if (inValue && depth === 0) { at++; return; } depth--; }
      if (!/\s/.test(c)) last = c;
      at++;
    }
  };
  const quoted = (q: string) => {
    let s = "";
    for (at++; at < source.length && source[at] !== q && source[at] !== "\n"; at++) { if (source[at] === "\\") at++; s += source[at] ?? ""; }
    at++;
    return s;
  };
  const template = () => {
    let s = "";
    for (at++; at < source.length && source[at] !== "`";) {
      if (source[at] === "\\") { s += source[at + 1] ?? ""; at += 2; continue; }
      if (source[at] === "$" && source[at + 1] === "{") { at += 2; s += GAP; const was = last; last = ""; code(true); last = was; continue; }
      s += source[at++];
    }
    at++;
    return s;
  };
  const pattern = () => {
    let set = false;
    for (at++; at < source.length && source[at] !== "\n"; at++) {
      if (source[at] === "\\") { at++; continue; }
      if (source[at] === "[") set = true;
      else if (source[at] === "]") set = false;
      else if (source[at] === "/" && !set) break;
    }
    at++;
  };
  code(false);
  return out;
}

/** The file without the lines that only name other files. */
const withoutImports = (source: string) => source.split("\n").filter((l) => !/^\s*(import\b|export\s+(\*|\{[^}]*\})\s+from\b)/.test(l)).join("\n");

/** The words no longer used that a file shows, each with the words around it. */
export function gone(source: string): string[] {
  const found: string[] = [];
  for (const whole of shown(withoutImports(source))) {
    if (!HAS_ZH.test(whole)) continue;
    for (const w of NOWHERE) {
      // Beside Chinese it is found below, as the others are: here, where a value or other words stand between.
      const word = new RegExp(`(?<![A-Za-z0-9_$./-])${w}(?![A-Za-z0-9_$/-])`, "gi"), beside = new RegExp(`[${ZH}][ \\t]*${w}|${w}[ \\t]*[${ZH}]`, "i");
      for (const m of whole.matchAll(word)) if (!beside.test(whole.slice(Math.max(0, m.index - 3), m.index + w.length + 3))) found.push(`${w}：${whole.slice(Math.max(0, m.index - 12), m.index + w.length + 12).replaceAll(GAP, "…").replace(/\s+/g, " ").trim()}`);
    }
    for (const piece of whole.split(GAP)) {
      const around = (i: number, n: number) => piece.slice(Math.max(0, i - 12), i + n + 12).replace(/\s+/g, " ").trim();
      for (const w of GONE) for (let i = piece.indexOf(w); i >= 0; i = piece.indexOf(w, i + 1)) found.push(`${w}：${around(i, w.length)}`);
      for (const w of BESIDE) {
        const beside = new RegExp(`(?:[${ZH}][ \\t]*(?<![A-Za-z0-9_$.-])${w}(?![A-Za-z0-9_$-]))|(?:(?<![A-Za-z0-9_$.-])${w}(?![A-Za-z0-9_$-])[ \\t]*[${ZH}])`, "gi");
        for (const m of piece.matchAll(beside)) found.push(`${w}：${around(m.index, m[0].length)}`);
      }
    }
  }
  return found;
}

const files = () => readdirSync(WEB).filter((f) => f.endsWith(".js")).sort();

test("nothing /app2 shows holds a word the glossary no longer uses", () => {
  assert.ok(files().length >= 20, "the page's files are read");
  const found = files().flatMap((f) => gone(readFileSync(join(WEB, f), "utf8")).map((w) => `${f}: ${w}`));
  assert.deepEqual(found, []);
});

test("what is shown is told from what is not: strings and a template's words, values read in their turn, no comment, no import, no pattern", () => {
  const src = [
    `// 主管 in a comment`,
    `/* 忽略, in a comment of`,
    `   more lines: lead 的 */`,
    `import { 職位 } from "./排程.js";`,
    `export { x } from "./連接.js";`,
    `const a = "一個字串", b = '另一個', c = /["'\`]主管[/]/.test(a) ? 1 / 2 : 3;`,
    'const d = html`<b title="標題">第一段 ${a ? html`<i>裡面的${b}</i>` : "沒有"} 第二段</b>`; // 收掉',
    `const e = "it's fine", f = "https://example.com/a//b";`,
  ].join("\n");
  const all = shown(withoutImports(src));
  assert.deepEqual(all, ["一個字串", "另一個", "<i>裡面的\u0000</i>", "沒有", `<b title="標題">第一段 \u0000 第二段</b>`, "it's fine", "https://example.com/a//b"]);
  assert.deepEqual(gone(src), [], "nothing of a comment, an import line or a pattern is taken for what is shown");
});

test("each word no longer used is found when shown, in a string or in a template; beside Chinese only, for the English ones", () => {
  for (const w of GONE) {
    assert.equal(gone(`const s = "這裡有${w}兩個字";`).length, 1, w);
    assert.equal(gone("const s = html`<span>${n} 個" + w + "</span>`;").length, 1, `${w} in a template`);
  }
  for (const w of BESIDE) {
    assert.equal(gone(`const s = "你和前台、各 ${w}";`).length, 1, `${w} after Chinese`);
    assert.equal(gone(`const s = "${w} 就會動起來";`).length, 1, `${w} before Chinese`);
    assert.equal(gone(`const s = "要${w}的計畫";`).length, 1, `${w} with no space, Chinese on both sides: found once`);
    assert.equal(gone(`const s = "「${w[0].toUpperCase()}${w.slice(1)}」是舊的說法";`).length, 1, `${w} in capitals, in Chinese quotes`);
    // No word shown: a name in the program, a longer word, a value between it and the Chinese, a string with no Chinese.
    assert.deepEqual(gone(`const ${w} = 1, s = "${w}";`), [], `${w} as a name, and alone in a string`);
    assert.deepEqual(gone(`const s = "中文 ${w}s 中文", t = "中文 my_${w} 中文", u = "中文 ${w}-1 中文", v = "中文 x.${w} 中文";`), [], `${w} inside a longer word`);
    assert.deepEqual(gone("const s = html`<b>中文${" + w + "}中文</b>`;"), [], `${w} as a value in a template`);
  }
});

test("hub is shown nowhere in a sentence: found beside Chinese, beside a value, and among other words; not as a name, a path or an address", () => {
  assert.equal(gone(`const s = "連不到 hub，沒有送出。";`).length, 1);
  assert.equal(gone("const s = `hub ${wait / 1000} 秒沒有回應`;").length, 1, "a value between it and the Chinese");
  assert.equal(gone("const s = `${name} 的對話：hub (v2) 讀不到`;").length, 1);
  assert.equal(gone(`const s = "the Hub 沒有回答";`).length, 1, "in capitals");
  assert.deepEqual(gone("const hub = 1, s = `${hub.url}：連上後會自己更新。`, t = \"hub\";"), [], "a name of the program's, and a string with no Chinese");
  assert.deepEqual(gone(`const s = "見 src/hub/talk.ts 的說明", t = "開 https://github.com/x 看", u = "中文 hubs 中文", v = "中文 my-hub.local 中文";`), [], "a path, an address, a longer word");
  // As the files were: each sentence that said hub is found where it stood.
  const was = [["office.js", "連不到 Atrium", "連不到 hub"], ["say-store.js", "Atrium ${SAY_WAIT / 1000} 秒沒有回應", "hub ${SAY_WAIT / 1000} 秒沒有回應"], ["say-store.js", "辦公室收下了，還沒進對話", "hub 收下了，還沒進對話"],
    ["talk.js", "辦公室自己記下的摘要", "hub 自己記下的摘要"], ["card.js", "重開 Atrium 之後", "重開 hub 之後"], ["two-bar.js", "Atrium 沒有回答", "hub 沒有回答"], ["place.js", "Atrium 拒絕了這次更改", "hub 拒絕了這次更改"]];
  for (const [file, now, before] of was) {
    const src = readFileSync(join(WEB, file), "utf8");
    assert.ok(src.includes(now), `${file} has ${now}`);
    assert.equal(gone(src.replace(now, before)).length, 1, `${file}: ${before}`);
  }
});

test("what only reads a word from elsewhere is not taken for a word shown", () => {
  // The board's model tags a check item 檢查 #n, and the office's tools are named mcp__office__…: read, not shown as they are.
  assert.deepEqual(gone(`const check = (m.tag ?? "").startsWith("檢查");`), []);
  assert.deepEqual(gone(`export const OFFICE_TOOL = "mcp__office__", SENDS = new Map([["ask_office", { kind: "跨辦公室的要求" }]]);`), []);
  assert.deepEqual(gone("const s = html`<${Tab} office=${office} lead=${lead} />`, t = `${office.error}：連上後會自己更新。`;"), []);
  assert.deepEqual(gone(`const s = "檢查一下這個資料夾";`), [], "to look at something is still said so");
});

test("put back into the page's own files, a word no longer used fails the first test: each of them, where words are shown", () => {
  const board = readFileSync(join(WEB, "board.js"), "utf8"), item = readFileSync(join(WEB, "talk-item.js"), "utf8");
  assert.ok(board.includes("大家都在待命") && item.includes('"合併前審查"'), "the words these are put beside are there");
  assert.deepEqual([gone(board), gone(item)], [[], []]);
  for (const w of GONE) {
    assert.equal(gone(board.replace("大家都在待命", `大家都在待命${w}`)).length, 1, `${w} in a template of board.js`);
    assert.equal(gone(item.replace('"合併前審查"', `"合併前審查${w}"`)).length, 1, `${w} in a string of talk-item.js`);
  }
  for (const w of BESIDE) {
    assert.equal(gone(board.replace("大家都在待命", `大家都在待命 ${w}`)).length, 1, `${w} in a template of board.js`);
    assert.equal(gone(item.replace('"合併前審查"', `"${w} 審查"`)).length, 1, `${w} in a string of talk-item.js`);
  }
  // As the files were before: each of the words taken out of them is found where it stood.
  const was = [["board.js", "大家都在待命", "大家都很安靜"], ["board.js", "正在讀取辦公室的狀態", "正在讀取 office 的狀態"], ["board.js", "辦公室就會動起來", "office 就會動起來"], ["shell.js", "各負責人", "各 lead"], ["say.js", "清掉這一列", "收掉這一列"],
    ["talk-item.js", "合併前審查", "合併前檢查"], ["talk-item.js", "關卡通過", "檢查通過"], ["talk-item.js", "關卡沒過", "檢查沒過"]];
  for (const [file, now, before] of was) {
    const src = readFileSync(join(WEB, file), "utf8");
    assert.ok(src.includes(now), `${file} has ${now}`);
    if (before === "大家都很安靜") continue; // 安靜 is on no list: its word (待命) is pinned where it is drawn, in test/web-board.test.ts
    assert.equal(gone(src.replace(now, before)).length, 1, `${file}: ${before}`);
  }
});
