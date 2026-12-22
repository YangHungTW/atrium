// The whole of /app: one walk through every tab (what is pressed is done, and still so after a reload), and its columns at each width.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { git } from "../src/hub/git.ts";
import { MOVED } from "../src/hub/web/place.js";
import { PAGE, PAGES, moved, office, browser, go, signIn, until, soon, frames, hasRead, readsAgain, sideBar, tabBar, floorOf, focusOf, rightOf, setRow, noSideways } from "./e2e.ts";

test("/app in a real browser: what is pressed is done, and still so after the page is loaded again", async (t) => {
  const b = await browser(t);
  if (!b) return;
  if (!moved(t, "chat", "needs", "reports", "set")) return;
  const stale = { now: false }, o = await office({ desk: true, stale });
  let ctx: any;
  try {
    ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await signIn(page, o);
    const open = async (hash: string) => { await go(page, `${o.url}${PAGE}${hash}`); await page.waitForLoadState("networkidle"); };

    await t.test("it loads with no error on the page", async () => {
      await open("");
      await page.getByRole("article").first().waitFor();
      assert.deepEqual(errors, []);
    });

    await t.test("前台: a request's earlier news is one row under it; opened, it stays open when the page draws again", async () => {
      await open("");
      const row = page.getByRole("button", { name: /更早的 3 則進度$/ });
      await row.waitFor();
      assert.equal(await row.innerText(), "更早的 3 則進度");
      const chat = page.getByRole("group", { name: "和前台的對話" });
      assert.equal(await chat.getByText("還在查").count(), 0, "folded");
      assert.match(await chat.innerText(), /修好了，到待辦合併\s*回覆\s*$/, "the newest answer shown, last");
      await row.click();
      await chat.getByText("還在查").waitFor();
      // Drawn again (the reply box opens under the newest answer), and once the page has read the hub again: still open.
      await chat.getByRole("button", { name: "回覆" }).last().click();
      await readsAgain(page, () => o.hub.updateSettings({ language: "zh-TW" }));
      assert.equal(await row.innerText(), "收起更早的 3 則進度");
      assert.equal(await chat.getByText("還在查").count(), 1);
      // A phone: the front desk's tab, the row a finger high, nothing wider than the screen.
      await page.setViewportSize({ width: 390, height: 844 });
      await open("#chat"); await page.reload(); await page.waitForLoadState("networkidle");
      const box = await row.boundingBox();
      assert.ok(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
      assert.ok(await noSideways(page) && await chat.evaluate((e: Element) => e.scrollWidth <= e.clientWidth));
      await page.setViewportSize({ width: 1440, height: 900 });
    });

    await t.test("the hub's code changed on disk: a line says so on every tab; not restartable from here, it leads to 設定", async () => {
      await open("");
      const bar = page.getByRole("status").filter({ hasText: "hub 的程式更新了" });
      assert.equal(await bar.count(), 0, "nothing while the code is the one it runs");
      stale.now = true;
      // Loaded again, not only a hash changed: what the hub says is read anew at once.
      await open("#plan"); await page.reload(); await page.waitForLoadState("networkidle");
      await bar.getByText("hub 的程式更新了，重啟後才會生效").waitFor();
      // Started by hand, not by launchd: it says so, and where to go.
      await bar.getByText("這個 hub 不是由 launchd 啟動的").waitFor();
      await bar.getByRole("button", { name: "到設定" }).click();
      await setRow(page, "重啟 hub").waitFor();
      for (const [w, high] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: high });
        assert.ok(await bar.isVisible(), `seen at ${w}px`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing wider than the screen at ${w}px`);
      }
      stale.now = false;
      await open(""); await page.reload(); await page.waitForLoadState("networkidle");
      await hasRead(page);
      assert.equal(await bar.count(), 0, "gone once the hub runs what is on disk");
    });

    await t.test("待辦: a left worker's branch is deleted after the second press, and stays gone", async () => {
      await open("#needs");
      const card = page.getByRole("article").filter({ hasText: "Kai" }).first();
      await card.waitFor();
      await card.getByRole("button", { name: "刪除分支", exact: true }).click();
      await card.getByRole("button", { name: "確定刪除？", exact: true }).click(); // the same button, asking once more
      await card.waitFor({ state: "detached", timeout: 10_000 });
      await open("#needs");
      await hasRead(page);
      assert.equal(await card.count(), 0, "gone after a reload");
      assert.equal(git(o.shop, ["branch", "--list", "atrium/desk-kai-*"]).trim(), "", "and in git");
    });

    await t.test("回報: a report that wanted an answer, marked answered, stays answered", async () => {
      await open("#reports");
      // What a report asks of the user stands under 待回覆, each with its own button to mark it answered.
      const owed = page.getByRole("region", { name: "待回覆" }).filter({ visible: true }).getByRole("button", { name: "✓ 標示已回覆" });
      await owed.first().waitFor();
      await owed.first().click();
      await owed.first().waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
      await open("#reports");
      await hasRead(page);
      assert.equal(await owed.count(), 0, "not owed after a reload");
      assert.ok(JSON.stringify(o.store.get("read") ?? []).includes("did:r1"), "kept by the hub");
    });

    await t.test("設定: a skill written on the page is kept, and turned off it stays off", async () => {
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      await page.getByRole("button", { name: /新增 skill|New skill/ }).click();
      await page.getByLabel("名稱，例如 mail-triage", { exact: true }).fill("e2e-skill");
      await page.getByLabel("一句話：什麼時候用", { exact: true }).fill("When testing the page.");
      await page.getByLabel("步驟", { exact: true }).fill("Press things, then reload.");
      // The button under the box, not another 新增 of the view: the box's own parent holds both (no name tells them apart).
      await page.getByLabel("步驟", { exact: true }).locator("xpath=..").getByRole("button", { name: /^(Add|新增)$/ }).click();
      await until(() => o.hub.skills.some((k) => k.name === "e2e-skill"), "the hub has the skill");
      assert.ok(o.hub.skills.some((k) => k.name === "e2e-skill"), "the hub has it");
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      // A skill is a line that opens (details and its summary, the elements themselves): no class, no id.
      const it = page.locator("details", { hasText: "e2e-skill" }).first();
      await it.locator("summary").click();
      await it.getByRole("button", { name: "停用" }).click();
      await until(() => o.hub.skills.find((k) => k.name === "e2e-skill")?.off === true, "the hub has the skill turned off");
      await open("#set");
      await setRow(page, "Skill").getByRole("button", { name: "管理" }).click();
      await it.waitFor();
      assert.match(await it.locator("summary").innerText(), /停用/, "off after a reload");
      assert.equal(o.hub.skills.find((k) => k.name === "e2e-skill")?.off, true);
    });

    await t.test("設定: who reviews work outside plans is Claude at first, and a platform chosen stays chosen", async () => {
      await open("#set");
      // The row and the list in it are called the same: the list is meant.
      const pick = page.getByRole("combobox", { name: "計畫外的工作由誰審查", exact: true });
      assert.equal(await pick.inputValue(), "claude");
      await pick.selectOption("codex");
      await until(() => o.hub.settings.reviewer.platform === "codex", "the hub has the reviewer chosen");
      await open("#set");
      assert.equal(await pick.inputValue(), "codex", "after a reload");
      assert.equal(o.hub.settings.reviewer.platform, "codex");
    });

    assert.deepEqual(errors, [], "no error on the page along the way");
  } finally {
    await ctx?.close().catch(() => {});
    await o.close();
  }
});

// What both pages have (the frame and 工作中): on the old page and on the one written again, each in its turn.
for (const PAGE of PAGES) test(`${PAGE}'s columns at each width: the front desk the widest, then 待辦, then 工作中; nothing slides sideways`, async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office();
  try {
    // A lead with a long name: on the narrow 工作中 column its name, its chip and its time share one row.
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Bartholomew-Maximilian Featherstonehaugh", office: shop.id, cwd: o.shop });
    const at = async (width: number, height: number, phone = false) => {
      const page = await (await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) })).newPage();
      await signIn(page, o);
      return page;
    };
    const open = async (page: any, hash: string) => { await go(page, `${o.url}${PAGE}${hash}`); await page.waitForLoadState("networkidle"); await floorOf(page).getByRole("heading", { level: 2, includeHidden: true }).first().waitFor({ state: "attached" }); }; // a phone hides the head, not the page
    // The columns' widths, which tab the page says it shows, and whatever is wider than its box (the page or a column).
    const TAB: Record<string, string> = { board: "工作中", plan: "計畫", docs: "文件", set: "設定" };
    /** The tab the bar at the side marks as the one shown (aria-current). */
    const shown = (page: any, tab: string) => sideBar(page).getByRole("button", { name: TAB[tab], exact: true, includeHidden: true }).and(page.locator('[aria-current="page"]'));
    const measure = async (page: any) => {
      const cols = { floor: floorOf(page), focus: focusOf(page), right: rightOf(page) };
      const w = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().width);
      // Each column and the boxes right inside it (the ones that scroll): none holds anything wider than itself.
      const over: string[] = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) ? ["page"] : [];
      for (const [k, col] of Object.entries(cols))
        over.push(...await col.evaluate((el: Element, k: string) => [el, ...el.children].filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 1).map((e) => (e === el ? k : `in ${k}`)), k));
      const now: string = (await sideBar(page).locator('[aria-current="page"]').textContent())?.trim() ?? "", tab = Object.keys(TAB).find((k) => TAB[k] === now) ?? now;
      return { tab, floor: await w(cols.floor), focus: await w(cols.focus), right: await w(cols.right), over };
    };

    for (const [width, height, floor, focus, right] of [[1280, 800, 280, 568, 360], [1440, 900, 288, 677, 403], [1920, 1080, 340, 988, 520]]) {
      await t.test(`${width}×${height}, 工作中: 前臺 ${focus} > 待辦 ${right} > 工作中 ${floor}`, async () => {
        const page = await at(width, height);
        await open(page, "#board");
        const m = await measure(page);
        assert.equal(m.tab, "board");
        assert.ok(m.focus > m.right && m.right > m.floor, JSON.stringify(m));
        for (const [k, want] of [["floor", floor], ["focus", focus], ["right", right]] as const) assert.ok(Math.abs(m[k] - want) <= 2, `${k}: ${m[k]}, not ${want}`);
        assert.ok(m.floor >= 278, "工作中 keeps room for its cards");
        assert.deepEqual(m.over, [], "nothing wider than its box");
        if (width < 1920) {
          // The person's card: the name (all of it, the chip too) ends before the time on its right begins.
          // (The offices where nobody works are folded: 安靜 on the old page, 待命中的辦公室 on the new one since its words follow the glossary.)
          const quiet = page.getByRole("button", { name: /^(安靜|待命中的辦公室)：/ });
          // On the new page, since "states": the name and the chip have a row of their own and the state is on the next (test/web-states.test.ts), and the lead's chip says 負責人.
          const states = PAGE === "/app2" && MOVED.includes("states");
          if (await quiet.count()) await quiet.first().click();
          // A person on the floor: a button with a face (an image that says their state), their name, their role's chip and their time.
          const people = floorOf(page).getByRole("button").filter({ has: page.getByRole("img") });
          await people.filter({ hasText: "Bartholomew" }).waitFor();
          const cards = [];
          for (const p of await people.all()) {
            const right = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().right);
            const name = p.getByText(/Featherstonehaugh$/), chip = p.getByText(states ? "負責人" : "lead", { exact: true }), time = p.getByText(/^(待命|z\s)/);
            const box = await time.count() ? (await time.boundingBox())! : null;
            cards.push({ name: await p.textContent(), right: Math.max(await right(name), await right(chip)), ro: box ? box.x : null, chip: (await chip.boundingBox())?.width ?? null, card: await right(p), under: box ? box.y - (await name.boundingBox())!.y : null });
          }
          const lead = cards.find((c) => c.name!.includes("Bartholomew"))!;
          assert.ok(lead.ro !== null && lead.chip! > 20, `the lead shows its chip and its time: ${JSON.stringify(lead)}`);
          // The name and the chip never run over what is beside them: the time on their right, or (the state being under them) the card's own edge.
          for (const c of cards) if (c.ro !== null) {
            if (states) assert.ok(c.right <= c.card + 0.5 && c.under! >= 12, `${width}px: the name and the chip stay inside the card, the state under them: ${JSON.stringify(c)}`);
            else assert.ok(c.right <= c.ro + 0.5, `${width}px: the name runs over the time by ${c.right - c.ro}px: ${JSON.stringify(c)}`);
          }
        }
        await page.context().close();
      });
    }

    await t.test("1440×900: another tab gives the floor its width back, and 工作中 takes the narrow one again", async () => {
      const page = await at(1440, 900);
      await open(page, "#board");
      const board = await measure(page);
      for (const tab of ["plan", "docs", "set"]) {
        await sideBar(page).getByRole("button", { name: TAB[tab], exact: true }).click();
        await shown(page, tab).waitFor();
        const m = await measure(page);
        assert.ok(m.floor >= 500 && m.floor > board.floor + 150, `${tab}: the floor ${m.floor}`);
        assert.ok(Math.abs(m.focus - 520) <= 2 && Math.abs(m.right - 340) <= 2, `${tab}: ${JSON.stringify(m)}`);
        assert.deepEqual(m.over, [], `${tab}: nothing wider than its box`);
      }
      await sideBar(page).getByRole("button", { name: TAB.board, exact: true }).click();
      await shown(page, "board").waitFor();
      const back = await measure(page);
      assert.ok(back.focus > back.right && back.right > back.floor, JSON.stringify(back));
      assert.ok(Math.abs(back.floor - board.floor) <= 2, "the same as before");
      await page.context().close();
    });

    await t.test("1024×768: the floor and 待辦 side by side, the front desk a tab in the bar and its sheet out of sight", async () => {
      const page = await at(1024, 768);
      await open(page, "#board");
      const m = await measure(page);
      assert.ok(await sideBar(page).getByRole("button", { name: "前台", exact: true }).isVisible(), "前台 in the bar");
      assert.ok(Math.abs(m.right - 320) <= 2 && Math.abs(m.floor - (1024 - 72 - 320)) <= 2, JSON.stringify(m));
      // Not opened: all of it is past the right edge, and nothing lies over the floor for it (an opened sheet shades the page behind it).
      const sheet = { left: await focusOf(page).evaluate((e: Element) => e.getBoundingClientRect().left), open: !await floorOf(page).evaluate((e: Element) => e.contains(document.elementFromPoint(300, 400))) };
      assert.ok(!sheet.open && sheet.left >= 1024, `the sheet waits off the right edge: ${JSON.stringify(sheet)}`);
      assert.ok(await noSideways(page), "no sideways scroll");
      await page.context().close();
    });

    await t.test("390×844: one column, no sideways scroll, every tab at the bottom 44px or more", async () => {
      const page = await at(390, 844, true);
      await open(page, "#board");
      const display = (l: any) => l.evaluate((e: Element) => getComputedStyle(e).display);
      const m = {
        scroll: await page.evaluate(() => document.documentElement.scrollWidth),
        floor: await floorOf(page).evaluate((e: Element) => e.getBoundingClientRect().width),
        hidden: [await display(sideBar(page)), await display(rightOf(page))],
        tabs: await tabBar(page).getByRole("button").or(tabBar(page).getByRole("link")).evaluateAll((all: Element[]) => all.map((e) => e.getBoundingClientRect().height)),
      };
      assert.ok(m.scroll <= 390, `scrollWidth ${m.scroll}`);
      assert.equal(Math.round(m.floor), 390, "the floor is the screen's width");
      assert.deepEqual(m.hidden, ["none", "none"]);
      assert.ok(m.tabs.length >= 7 && m.tabs.every((x: number) => x >= 44), `tab heights ${m.tabs}`);
      await page.context().close();
    });
  } finally {
    await o.close();
  }
});

// The page as it was (/app1, whatever /app is set to): what the user said last stays last. Before, a request went to the
// end with each news of it, and what was said after it was found above, out of sight once the page was loaded again.
test("/app1, the front desk's conversation (1440 and 390): requests in the order the user said them, an earlier one's later answer under it; loaded again, what was said last is in sight", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)!;
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)!;
    const done = (id: string) => until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", `task ${id} is done`);
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    /** Said to the front desk, which answers at once. */
    const saidAndAnswered = async (text: string, answer: string) => {
      const task = o.hub.instruct(text);
      o.hub.answerUser(desk.id, answer); deskAgent.finish();
      await done(task.id);
      return task;
    };
    // A is said to an office's lead, who is still at work on it when B is said and answered.
    const A = o.hub.instruct("A：請倉庫盤點", shop.id);
    await sleep(20);
    const B = await saidAndAnswered("B：剛說的這一句", "B 的回答");

    const pages: any[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.locator(`[data-asked="${B.id}"]`).waitFor();
      pages.push(page);
    }
    /** Where each of `texts` is, from the top of the page, and the list they scroll in: its box and how far it is from its end. */
    const look = (page: any, texts: string[]) => page.evaluate(({ texts, last }: { texts: string[]; last: string }) => {
      let list = document.querySelector(`[data-asked="${last}"]`)!.parentElement!;
      while (!/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement!;
      const rows = [...list.querySelectorAll(".msg")] as HTMLElement[], box = list.getBoundingClientRect();
      const asked = list.querySelector(`[data-asked="${last}"]`)!.getBoundingClientRect();
      return {
        order: texts.map((x) => rows.findIndex((r) => r.innerText.includes(x))),
        list: [Math.round(box.top), Math.round(box.bottom)], asked: [Math.round(asked.top), Math.round(asked.bottom)],
        fromEnd: Math.round(list.scrollHeight - list.clientHeight - list.scrollTop), top: Math.round(list.scrollTop),
      };
    }, { texts, last: B.id });
    const rising = (order: number[]) => order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1]));

    await t.test("A still at work, B answered: A and who is at work on it stand above B and its answer", async () => {
      for (const page of pages) {
        await page.getByText("Rin · 處理中…").waitFor();
        const m = await look(page, ["A：請倉庫盤點", "Rin · 處理中…", "B：剛說的這一句", "B 的回答"]);
        assert.ok(rising(m.order), JSON.stringify(m));
      }
    });

    await t.test("A is answered after B: top to bottom A, A's answer, B, B's answer; loaded again the page rests at its end with B in sight", async () => {
      // Longer than a screen: what stands under it is out of sight unless the page is at its end.
      o.hub.answerUser(rin.id, Array.from({ length: 40 }, (_, i) => `A 的回答第 ${i + 1} 行`).join("\n\n"), false, { summary: "盤點好了" }); rinAgent.finish();
      await done(A.id);
      for (const page of pages) {
        await page.getByText("A 的回答第 40 行").waitFor();
        const texts = ["A：請倉庫盤點", "A 的回答第 40 行", "B：剛說的這一句", "B 的回答"];
        assert.ok(rising((await look(page, texts)).order), JSON.stringify(await look(page, texts)));
        await page.reload(); await page.waitForLoadState("networkidle");
        await page.locator(`[data-asked="${B.id}"]`).waitFor();
        const m = await look(page, texts);
        assert.ok(rising(m.order), JSON.stringify(m));
        assert.ok(m.fromEnd <= 8, `at its end: ${JSON.stringify(m)}`);
        assert.ok(m.asked[0] >= m.list[0] && m.asked[1] <= m.list[1], `what was said last is inside the list: ${JSON.stringify(m)}`);
      }
    });

    await t.test("read further up, an answer more arrives: the page stays where it was", async () => {
      const at = [];
      for (const page of pages) {
        await page.evaluate((last: string) => {
          let list = document.querySelector(`[data-asked="${last}"]`)!.parentElement!;
          while (!/auto|scroll/.test(getComputedStyle(list).overflowY)) list = list.parentElement!;
          list.scrollTop = 40;
        }, B.id);
        at.push((await look(page, [])).top);
      }
      assert.deepEqual(at, [40, 40]);
      await saidAndAnswered("C：再一句", "C 的回答");
      for (const page of pages) {
        await page.getByText("C 的回答").waitFor({ state: "attached" });
        const m = await look(page, ["A：請倉庫盤點", "A 的回答第 40 行", "B：剛說的這一句", "B 的回答", "C：再一句", "C 的回答"]);
        assert.ok(rising(m.order), JSON.stringify(m));
        assert.equal(m.top, 40, JSON.stringify(m));
      }
    });
    for (const page of pages) await page.context().close();
  } finally {
    await o.close();
  }
});

// 更早的對話 once showed 30 more until the page was loaded again, or a view was opened over the conversation and closed: then 30 again.
test("/app1, 40 things said (1440 and 390): 更早的對話 shows all 40, and so it stays when the page is loaded again and when a person's view is closed; a new tab shows 30, and so does a number the tab cannot have kept", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const desk = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), deskAgent = o.adapters.at(-1)!;
    for (let i = 1; i <= 40; i++) {
      const task = o.hub.instruct(`第 ${i} 句`);
      o.hub.answerUser(desk.id, `第 ${i} 句的回答`); deskAgent.finish();
      await until(() => o.hub.snapshot().tasks.find((x) => x.id === task.id)?.status === "done", `request ${i} is answered`);
    }
    const said = (page: any) => page.locator("[data-asked]").count();
    const earlier = (page: any) => page.getByRole("button", { name: "更早的對話", exact: true });
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await t.test(`${width}×${height}`, async () => {
        const ctx = await b.newContext({ viewport: { width, height } }), page = await ctx.newPage(), errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        // The person opened below is a fake program with no terminal to show: the page asks for it and is told 404, which is not this test's.
        page.on("console", (m: any) => { if (m.type() === "error" && !/favicon|\/api\/term\//.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
        await signIn(page, o);
        const open = async (p: any) => { await go(p, `${o.url}/app1#chat`); await p.getByText("第 40 句的回答").waitFor(); };
        await open(page);
        assert.equal(await said(page), 30, "30 at first");
        await earlier(page).click();
        await page.getByText("第 1 句的回答").waitFor();
        assert.deepEqual([await said(page), await earlier(page).count()], [40, 0], "all 40, and nothing earlier to ask for");
        await page.reload(); await page.waitForLoadState("networkidle");
        await page.getByText("第 40 句的回答").waitFor();
        assert.equal(await said(page), 40, "loaded again: still 40");
        if (width >= 1440) {
          // Wide, a person's view opens over the conversation in the middle; closed, the conversation is made anew.
          await page.getByRole("button").filter({ has: page.getByRole("img") }).filter({ hasText: "Dana" }).first().click();
          await page.getByRole("button", { name: "關閉" }).click();
          await page.getByText("第 40 句的回答").waitFor();
          assert.equal(await said(page), 40, "a view opened and closed: still 40");
        }
        // Another tab has kept nothing.
        const other = await ctx.newPage();
        await open(other);
        assert.equal(await said(other), 30, "a new tab: 30");
        await other.close();
        // What the tab cannot have kept: 30, and no error.
        for (const bad of ["abc", "-5", "1e9", "40.5", ""]) {
          await page.evaluate((v: string) => sessionStorage.setItem("atrium.chat.shown", v), bad);
          await page.reload(); await page.waitForLoadState("networkidle");
          await page.getByText("第 40 句的回答").waitFor();
          assert.deepEqual([await said(page), await earlier(page).count()], [30, 1], `kept ${JSON.stringify(bad)}`);
        }
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  } finally {
    await o.close();
  }
});

// Letting the front desk go cancels what it was at work on (hub.ts fire()); the conversation used to draw nothing of what was cancelled,
// so what the user had just said to it was gone from the page.
test("/app1, the front desk let go while at work on what the user said (1440 and 390): loaded again, the words are where they were said, marked 已取消，沒有做, with nobody at work under them; what is said to the next desk is last", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const done = (id: string) => until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", `task ${id} is done`);
    const first = o.hub.instruct("第一句：已經答完的");
    o.hub.answerUser(dana.id, "第一句的回答"); danaAgent.finish();
    await done(first.id);
    const lost = o.hub.instruct("第二句：前台還在做就被解僱");
    const pages: any[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.locator(`[data-asked="${lost.id}"]`).waitFor();
      await page.getByText("Dana · 處理中…").waitFor();
      pages.push(page);
    }
    await o.hub.fire(dana.id);
    assert.equal(o.hub.snapshot().tasks.find((x) => x.id === lost.id)!.status, "cancelled", "the hub cancels what the desk had");
    const elif = await o.hub.hire({ platform: "claude", role: "desk", name: "Elif" }), elifAgent = o.adapters.at(-1)!;
    const next = o.hub.instruct("第三句：對新前台說的");
    o.hub.answerUser(elif.id, "第三句的回答"); elifAgent.finish();
    await done(next.id);
    for (const page of pages) {
      await page.reload(); await page.waitForLoadState("networkidle");
      await page.locator(`[data-asked="${next.id}"]`).waitFor();
      const said = page.locator(`[data-asked="${lost.id}"]`);
      assert.deepEqual((await said.innerText()).split("\n").map((x: string) => x.trim()).filter(Boolean).slice(1), ["第二句：前台還在做就被解僱", "已取消，沒有做"]);
      // Top to bottom: each thing said, the answers of the two that were answered, and nothing else: nobody at work, no empty answer.
      const rows = await page.locator(`[data-asked="${lost.id}"]`).locator("xpath=..").locator(".msg").evaluateAll((all: HTMLElement[]) => all.map((e) => (e.matches(".me") ? "你" : "答") + "：" + (e.querySelector(".txt, .md")?.textContent ?? e.innerText).trim().split("\n")[0]));
      assert.deepEqual(rows, ["你：第一句：已經答完的", "答：第一句的回答", "你：第二句：前台還在做就被解僱", "你：第三句：對新前台說的", "答：第三句的回答"]);
      assert.equal(await page.getByText("處理中…").count(), 0);
    }
    for (const page of pages) await page.context().close();
  } finally {
    await o.close();
  }
});

// The user's two pictures of 12/22: with an earlier request still at work, they say something; the front desk answers at length and
// its lead gives out three things. The page went to its end with each answer, so what they had just said was screens above.
test("/app1, a long answer and three things given out after what the user said (1440 and 390): their words stay in sight, the page open or loaded again; 最新 goes to the end; a short answer leaves the page at its end; who has three things is one line", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)!;
    for (const name of ["Iris", "Theo"]) await o.hub.hire({ platform: "claude", role: "worker", name, office: shop.id, cwd: o.shop });
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    /** The desk says `text` to the user and is done with what it was on (and with what came back to it meanwhile). */
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
    // An earlier request, passed on: its lead gave Theo work that is still being done.
    o.hub.instruct("較早的要求：把這件事排進計畫");
    await o.hub.giveToTeam(dana.id, "shop", "使用者說：把這件事排進計畫");
    await deskAnswers("已轉給 Shop 的團隊。");
    assert.match(o.hub.assignTask(rin.id, "Theo", "計畫的第一項", "做"), /^Assigned to Theo/);
    o.hub.answerUser(rin.id, "計畫開始了。"); rinAgent.finish();
    await until(() => !busy(rin.id), "the lead is done");
    if (busy(dana.id)) await deskAnswers("Shop 回報：計畫開始了。");

    const pages: any[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.getByText("Theo · 處理中…").waitFor();
      pages.push(page);
    }
    const [wide, phone] = pages;
    /** The list, what the user said last and each of `texts` (the last row that has it), top and bottom from the top of the page; how far the list is from its end. */
    const look = (page: any, texts: string[] = []) => page.evaluate((texts: string[]) => {
      const list = document.querySelector(".chat") as HTMLElement, box = (e?: Element | null) => { const r = e?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom)] : null; };
      const rows = [...list.querySelectorAll(".msg")] as HTMLElement[], latest = list.querySelector(".tolatest") as HTMLElement;
      return {
        list: box(list)!, said: box(rows.filter((r) => r.matches(".me")).at(-1))!, rows: texts.map((x) => box(rows.filter((r) => r.innerText.includes(x)).at(-1))),
        fromEnd: Math.round(list.scrollHeight - list.clientHeight - list.scrollTop), latest: latest.hidden ? null : box(latest.querySelector("button")),
      };
    }, texts);
    const inside = (m: any, r: number[] | null) => !!r && r[0] >= m.list[0] && r[1] <= m.list[1];
    const say = async (page: any, text: string) => {
      await page.getByPlaceholder("說一件要做的事…").fill(text);
      await page.getByRole("button", { name: "交辦" }).click();
      for (const p of pages) await p.locator(".msg.me").filter({ hasText: text.split("\n")[0] }).waitFor();
    };
    const settled = async (page: any, so: (m: any) => boolean, what: string) => { let m: any; await soon(async () => so(m = await look(page)), () => `${what}: ${JSON.stringify(m)}`); };

    await t.test("said from the page's own box: in sight at once; answered in three lines, the page is at its end with the words and the answer in sight, and no 最新", async () => {
      await say(phone, "短的那一句");
      for (const page of pages) await settled(page, (m) => inside(m, m.said), "what was just said is in sight");
      await deskAnswers(lines(3, "短回答"));
      for (const page of pages) {
        await page.getByText("短回答第 3 行").waitFor();
        await settled(page, (m) => m.fromEnd <= 8, "at its end");
        const m = await look(page, ["短回答第 3 行"]);
        assert.ok(inside(m, m.said) && inside(m, m.rows[0]) && m.latest === null, JSON.stringify(m));
      }
    });

    await t.test("a 40-line answer and three things given to one person: the words stay in sight while the page is open; 最新 (44px or more) goes to the end, where what was given out and who is at work are, and is gone there", async () => {
      await say(wide, "1. 改15分\n2. 可以改\n3. 要\n4. 是\n5. 可以\n6. 刪\n7. 不做\n8. 不用");
      for (const page of pages) await settled(page, (m) => inside(m, m.said), "what was just said is in sight");
      await o.hub.giveToTeam(dana.id, "shop", "使用者回了八項，請照做");
      await deskAnswers(lines(40, "長回答"));
      for (const title of ["把 main 推到 origin", "清理驗收截圖", "定稿舊畫面的修正"]) assert.match(o.hub.assignTask(rin.id, "Iris", title, "做"), /^Assigned to Iris/);
      for (const page of pages) {
        await page.getByText("Iris · 處理中…　另有 2 件排隊").waitFor({ state: "attached" });
        await page.getByText("長回答第 40 行").waitFor({ state: "attached" });
        // One line a person under a request: Iris's three things, Rin's one; Theo's is under the earlier request.
        assert.deepEqual(await Promise.all(["Iris · ", "Rin · ", "Theo · "].map((who) => page.locator(".chat .msg").filter({ hasText: who }).count())), [1, 1, 1]);
        assert.equal(await page.locator(".chat .msg.passed").filter({ hasText: "→ Iris：" }).count(), 3, "what was given out is a line each, as before");
        const m = await look(page);
        assert.ok(inside(m, m.said), `the words are inside the list: ${JSON.stringify(m)}`);
        assert.ok(m.fromEnd > m.list[1] - m.list[0], `more than a screen from its end: ${JSON.stringify(m)}`);
        assert.ok(m.latest && m.latest[1] - m.latest[0] >= 44 && m.latest[1] <= m.list[1] && m.latest[0] >= m.list[0], `最新 is there, a finger high, inside the list: ${JSON.stringify(m)}`);
        await page.getByRole("button", { name: "↓ 最新" }).click();
        await settled(page, (x) => x.fromEnd <= 8 && x.latest === null, "at its end, 最新 gone");
        const end = await look(page, ["→ Iris：定稿舊畫面的修正", "Iris · 處理中…"]);
        assert.ok(inside(end, end.rows[0]) && inside(end, end.rows[1]), JSON.stringify(end));
        // At its end because the user went there: drawn again, it stays there.
        o.hub.updateSettings({ language: "zh-TW" });
        await page.waitForTimeout(600);
        assert.ok((await look(page)).fromEnd <= 8, "it stays at its end");
      }
    });

    await t.test("loaded again: the words are in sight, 最新 is there", async () => {
      for (const page of pages) {
        await page.reload(); await page.waitForLoadState("networkidle");
        await page.getByText("長回答第 40 行").waitFor({ state: "attached" });
        await settled(page, (m) => inside(m, m.said) && !!m.latest, "the words in sight, 最新 there");
        const m = await look(page);
        assert.ok(m.said[0] - m.list[0] <= 40, `at the top of the list: ${JSON.stringify(m)}`);
        assert.ok(await noSideways(page));
      }
    });
    for (const page of pages) await page.context().close();
  } finally {
    await o.close();
  }
});

// A person's conversation gave its last 40 turns and no way to the ones before. Now 100, and 更早 asks the hub for a hundred more.
test("/app1, a person with 250 turns (390 and 1440): the hub gives 100 unless asked for more, 1000 at most; 更早 on their conversation shows 200 with what was at the top still in sight, and so it stays when read again; one with exactly 100 has no 更早, and 100 long turns are drawn within a second", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const rin = await o.hub.hire({ platform: "claude", role: "worker", name: "Rin", cwd: o.shop });
    const done = (id: string) => until(() => o.hub.snapshot().tasks.find((x) => x.id === id)?.status === "done", `task ${id} is done`);
    // Dana: 125 things said and answered, 250 turns. Rin: 100 things said to them, 2,000 characters each, 100 turns exactly.
    for (let i = 1; i <= 125; i++) { const task = o.hub.instruct(`第 ${i} 句`); o.hub.answerUser(dana.id, `第 ${i} 句的回答`); danaAgent.finish(); await done(task.id); }
    const long = (what: string) => `${what}：${"很長的一段字，".repeat(285)}`.slice(0, 2000);
    for (let i = 1; i <= 100; i++) await o.hub.say(rin.id, long(`長的第 ${i} 句`));

    const first = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await signIn(first, o);
    await t.test("GET /api/person/<id>: 100 and more: true; ?turns=200 gives 200; ?turns=1000 all 250 and more: false; 0, -5, abc are 100 and 1e9 is 1000", async () => {
      await go(first, `${o.url}/app1#board`);
      const got = (id: string, turns?: string) => first.evaluate(async ([id, turns]: (string | undefined)[]) => {
        const r = await fetch(`/api/person/${id}${turns === undefined ? "" : `?turns=${turns}`}`), j = await r.json();
        return [r.status, j.turns.length, j.more];
      }, [id, turns]);
      assert.deepEqual([await got(dana.id), await got(dana.id, "200"), await got(dana.id, "1000")], [[200, 100, true], [200, 200, true], [200, 250, false]]);
      assert.deepEqual([await got(dana.id, "0"), await got(dana.id, "-5"), await got(dana.id, "abc"), await got(dana.id, "1e9")], [[200, 100, true], [200, 100, true], [200, 100, true], [200, 250, false]]);
      assert.deepEqual(await got(rin.id), [200, 100, false]);
    });
    await first.context().close();

    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await t.test(`${width}×${height}: 更早 on a person's conversation`, async () => {
        const ctx = await b.newContext({ viewport: { width, height } }), page = await ctx.newPage(), errors: string[] = [];
        page.on("pageerror", (e: Error) => errors.push(e.message));
        await signIn(page, o);
        await go(page, `${o.url}/app1#board`);
        const turns = page.locator("#turns"), earlier = turns.getByRole("button", { name: "更早", exact: true });
        const open = async (name: string) => {
          await floorOf(page).getByRole("button").filter({ has: page.getByRole("img") }).filter({ hasText: name }).first().click();
          // Wider than a phone a person opens on their terminal: 對話 is beside it.
          if (width > 390) await page.getByRole("button", { name: "對話", exact: true }).click();
        };
        await open("Dana");
        await turns.getByText("第 125 句的回答").waitFor();
        assert.equal(await turns.locator(".msg:not(.now)").count(), 100);
        const box = await earlier.boundingBox();
        assert.ok(box && box.height >= 44, `更早 a finger high: ${JSON.stringify(box)}`);
        assert.ok(await noSideways(page) && await turns.evaluate((e: Element) => e.scrollWidth <= e.clientWidth), "nothing wider than the screen");
        // Read from the top: what is first there (the 76th thing said) is still in sight once the hundred before it are above it.
        await turns.evaluate((e: Element) => { e.scrollTop = 0; });
        const top = turns.locator(".msg:not(.now)").first();
        assert.match(await top.innerText(), /第 76 句$/);
        await earlier.click();
        await soon(async () => await turns.locator(".msg:not(.now)").count() === 200, "200 turns");
        const [list, was] = [await turns.boundingBox(), await turns.locator(".msg:not(.now)").filter({ hasText: /第 76 句$/ }).boundingBox()];
        assert.ok(list && was && was.y >= list.y - 1 && was.y + was.height <= list.y + list.height, `what was at the top is in sight: ${JSON.stringify([list, was])}`);
        // The page reads their conversation again every few seconds: still 200, and still asked for by that number.
        await (await page.waitForRequest((q: any) => q.url().endsWith(`/api/person/${dana.id}?turns=200`), { timeout: 10_000 })).response();
        await frames(page);
        assert.equal(await turns.locator(".msg:not(.now)").count(), 200);
        await earlier.click();
        await soon(async () => await turns.locator(".msg:not(.now)").count() === 250, "all 250");
        assert.equal(await earlier.count(), 0, "nothing earlier: no 更早");
        await page.getByRole("button", { name: "關閉" }).click();

        // Exactly 100 turns of 2,000 characters: no 更早, and drawn within a second of being opened.
        const began = Date.now();
        await open("Rin");
        await soon(async () => await turns.locator(".msg:not(.now)").count() === 100, "Rin's 100 turns");
        const took = Date.now() - began;
        assert.ok(took < 1000, `drawn in ${took} ms`);
        assert.equal(await earlier.count(), 0);
        assert.deepEqual(errors, []);
        await ctx.close();
      });
    }
  } finally {
    await o.close();
  }
});

// Requests stand in the order they were said (o1), so an answer that comes to an earlier one comes above what the user said last,
// maybe out of sight, and nothing else on the page tells of it (回報 lists routines only): a row in the conversation does.
test("/app1, an answer comes to an earlier request (1440 and 390): 較早的要求有新回答 is there while it has not been in sight, and what the user said last stays where it was; pressed, the answer is in sight and the row is gone; two say 2 則; none for one that comes in sight or for the last request's own long answer; after a reload it is still there until seen (o10)", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)!;
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    /** The lead answers what it is on; the desk, given that answer, tells the user: it stands under the request it came from. */
    const teamAnswers = async (text: string) => {
      const was = busy(rin.id);
      o.hub.answerUser(rin.id, text); rinAgent.finish();
      await until(() => !!busy(dana.id) && busy(rin.id) !== was, "the answer is with the desk");
      await deskAnswers(`Shop 回報：${text}`);
    };
    const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
    // Four requests, each passed to the team, which is still on the first: said before the page is opened.
    for (const name of ["甲", "乙", "丙", "丁"]) {
      o.hub.instruct(`${name}：請 Shop 做${name}這件事`);
      await o.hub.giveToTeam(dana.id, "shop", `使用者說：做${name}這件事`);
      await deskAnswers(`${name} 已轉給 Shop 的團隊。`);
    }
    const pages: any[] = [], errors: string[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      page.on("pageerror", (e: Error) => errors.push(e.message));
      // (The browser asks for a favicon when a page is loaded again; the office has none.)
      page.on("console", (m: any) => { if (m.type() === "error" && !/favicon/.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.getByText("丁 已轉給 Shop 的團隊。").waitFor();
      pages.push(page);
    }
    const [wide, phone] = pages;
    /** The list, what the user said last, the last row with each of `texts`, the two rows over the list's lower corners (their words and boxes, null when hidden), and how far from its end. */
    const look = (page: any, texts: string[] = []) => page.evaluate((texts: string[]) => {
      const list = document.querySelector(".chat") as HTMLElement, box = (e?: Element | null) => { const r = e?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)] : null; };
      const rows = [...list.querySelectorAll(".msg")] as HTMLElement[], over = (c: string) => { const w = list.querySelector(c) as HTMLElement, b = w.querySelector("button") as HTMLElement; return w.hidden ? null : { text: b.innerText.trim(), box: box(b)! }; };
      return { list: box(list)!, said: box(rows.filter((r) => r.matches(".me")).at(-1))!, rows: texts.map((x) => box(rows.filter((r) => r.innerText.includes(x)).at(-1))), news: over(".tonews"), latest: over(".tolatest"), fromEnd: Math.round(list.scrollHeight - list.clientHeight - list.scrollTop) };
    }, texts);
    const inside = (m: any, r: number[] | null) => !!r && r[0] >= m.list[0] && r[1] <= m.list[1];
    const settled = async (page: any, so: (m: any) => boolean, what: string, texts: string[] = []) => { let m: any; await soon(async () => so(m = await look(page, texts)), () => `${what}: ${JSON.stringify(m)}`); return m; };

    await t.test("the last request's own long answer: no such row, 最新 only", async () => {
      await phone.getByPlaceholder("說一件要做的事…").fill("戊：剛說的這一句");
      await phone.getByRole("button", { name: "交辦" }).click();
      for (const page of pages) await page.locator(".msg.me").filter({ hasText: "戊：剛說的這一句" }).waitFor();
      await deskAnswers(lines(30, "戊的回答"));
      for (const page of pages) {
        await page.getByText("戊的回答第 30 行").waitFor({ state: "attached" });
        const m = await settled(page, (x) => inside(x, x.said) && !!x.latest, "rests at what was said, 最新 there");
        assert.equal(m.news, null, JSON.stringify(m));
      }
    });

    await t.test("甲 is answered, above and out of sight: the row is there over the conversation's top, not over 最新, a finger high; what the user said last is whole and the row is not over it; pressed, the answer is in sight and the row is gone", async () => {
      const was = await Promise.all(pages.map((page) => look(page)));
      await teamAnswers("甲做完了");
      for (const [i, page] of pages.entries()) {
        await page.getByText("Shop 回報：甲做完了").waitFor({ state: "attached" });
        const m = await settled(page, (x) => !!x.news, "the row is there", ["Shop 回報：甲做完了"]);
        assert.equal(m.news.text, "較早的要求有新回答");
        assert.ok(!inside(m, m.rows[0]), `the answer is out of sight: ${JSON.stringify(m)}`);
        const n = m.news.box, l = m.latest.box;
        // (The row was at the lower left and what was said last did not move. It is over the top left now. For a while what was said last
        // always came down under it; now only where the row would stand over those words: beside the row, as here, they stay where they were.)
        const over = (a: number[]) => a[0] < n[1] && a[1] > n[0] && a[2] < n[3] && a[3] > n[2];
        assert.ok(inside(m, m.said) && !over(m.said) && (over(was[i].said) ? m.said[0] >= n[1] && m.said[0] - n[1] <= 10 : Math.abs(m.said[0] - was[i].said[0]) <= 2), `what was said last is whole, the row not over it, and it moved only if the row would have been: ${JSON.stringify([was[i].said, m.said, n])}`);
        assert.ok(n[0] - m.list[0] <= 24, `over the conversation's top: ${JSON.stringify([n, m.list])}`);
        assert.ok(n[1] - n[0] >= 44 && n[0] >= m.list[0] && n[1] <= m.list[1] && n[2] >= m.list[2] && n[3] <= m.list[3], `a finger high, inside the list: ${JSON.stringify(m)}`);
        assert.ok(m.latest && n[1] <= l[0], `above 最新, not over it: ${JSON.stringify([n, l])}`);
        assert.ok(await noSideways(page));
        await page.getByRole("button", { name: "較早的要求有新回答" }).click();
        const then = await settled(page, (x) => x.news === null && inside(x, x.rows[0]), "the answer in sight, the row gone", ["Shop 回報：甲做完了"]);
        assert.ok(then.latest, "最新 is still there: the end is not in sight");
      }
    });

    await t.test("乙 and 丙 are answered while the page is at its end: 2 則; pressed, it is at 乙's (the earlier), whose length leaves 丙's out of sight: one more; that one seen, the row is gone", async () => {
      for (const page of pages) { await page.getByRole("button", { name: "↓ 最新" }).click(); await settled(page, (x) => x.fromEnd <= 8, "at its end"); }
      await teamAnswers(lines(30, "乙做完了"));
      await teamAnswers("丙做完了");
      for (const page of pages) {
        await page.getByText("Shop 回報：丙做完了").waitFor({ state: "attached" });
        const m = await settled(page, (x) => x.news?.text === "較早的要求有 2 則新回答", "two of them");
        assert.ok(m.fromEnd <= 8, `still at its end: ${JSON.stringify(m)}`);
        await page.getByRole("button", { name: "較早的要求有 2 則新回答" }).click();
        const at = await settled(page, (x) => x.news?.text === "較早的要求有新回答", "one more", ["Shop 回報：乙做完了第 1 行", "Shop 回報：丙做完了"]);
        assert.ok(at.rows[0][0] >= at.list[0] && at.rows[0][0] < at.list[1] && !inside(at, at.rows[1]), `at 乙's answer, 丙's not in sight: ${JSON.stringify(at)}`);
        await page.locator(".chat .msg").filter({ hasText: "Shop 回報：丙做完了" }).last().evaluate((e: Element) => e.scrollIntoView({ block: "center" }));
        await settled(page, (x) => x.news === null, "both seen: gone");
      }
    });

    await t.test("丁 is answered while its request is being read: it comes in sight, the page stays where it was, and there is no row", async () => {
      const was: any[] = [];
      for (const page of pages) {
        await page.locator(".chat .msg.me").filter({ hasText: "丁：請 Shop 做丁這件事" }).evaluate((e: Element) => e.scrollIntoView({ block: "start" }));
        await frames(page);
        was.push(await look(page, ["丁：請 Shop 做丁這件事"]));
      }
      await teamAnswers("丁做完了");
      for (const [i, page] of pages.entries()) {
        await page.getByText("Shop 回報：丁做完了").waitFor();
        await frames(page);
        const m = await look(page, ["丁：請 Shop 做丁這件事", "Shop 回報：丁做完了"]);
        assert.ok(inside(m, m.rows[1]) && m.news === null, JSON.stringify(m));
        // Measured from the list's own top: 現況 above it loses a line when the team is done, and the list moves up with all that is in it.
        assert.ok(Math.abs((m.rows[0][0] - m.list[0]) - (was[i].rows[0][0] - was[i].list[0])) <= 2, `the page stayed: ${JSON.stringify([was[i].list, was[i].rows[0], m.list, m.rows[0]])}`);
      }
    });

    await t.test("loaded again (o10): the row is still there; pressed, at that answer and gone; loaded once more, no row; a new tab has none; a value that cannot be read is none; nothing in the console", async () => {
      // One more comes to an earlier request, out of sight (the page at its end), and the page is loaded again before it is looked at.
      for (const page of pages) { await page.getByRole("button", { name: "↓ 最新" }).click(); await settled(page, (x) => x.fromEnd <= 8, "at its end"); }
      o.hub.instruct("己：再一件給 Shop");
      await o.hub.giveToTeam(dana.id, "shop", "使用者說：再一件");
      await deskAnswers("己 已轉給 Shop 的團隊。");
      o.hub.instruct("庚：最後說的這一句");
      await deskAnswers(lines(30, "庚的回答"));
      await teamAnswers("己做完了");
      for (const page of pages) {
        await settled(page, (x) => x.news?.text === "較早的要求有新回答", "the row, before the reload");
        await page.reload(); await page.waitForLoadState("networkidle");
        await page.getByText("庚的回答第 30 行").waitFor({ state: "attached" });
        // (Before o10: no row after a reload. A phone loads the page again on its own; what has not been in sight is kept for the tab.)
        const m = await settled(page, (x) => inside(x, x.said) && !!x.latest && x.news?.text === "較早的要求有新回答", "rests at what was said last, the row still there");
        assert.ok(await noSideways(page));
        // Kept for the tab: that answer's key (and whatever else came and was never drawn, a folded line of progress: it is no row's).
        const keptRows = () => page.evaluate(() => (JSON.parse(sessionStorage.getItem("atrium.chat.news") ?? "[]") as string[]).map((k) => (document.querySelector(`[data-piece="${k}"]`) as HTMLElement)?.innerText.replace(/\s+/g, " ") ?? "").filter(Boolean));
        assert.match((await keptRows()).join("|"), /^[^|]*Shop 回報：己做完了[^|]*$/, "kept: the one answer that waits to be seen");
        await page.getByRole("button", { name: "較早的要求有新回答", exact: true }).click();
        const at = await settled(page, (x) => x.news === null && inside({ list: x.list }, [x.rows[0]?.[0], Math.min(x.rows[0]?.[1], x.list[1]), 0, 0]), "at that answer, the row gone", ["Shop 回報：己做完了"]);
        assert.ok(at.rows[0], JSON.stringify(at));
        assert.deepEqual(await keptRows(), [], "seen: no longer kept");
        await page.reload(); await page.waitForLoadState("networkidle");
        await page.getByText("庚的回答第 30 行").waitFor({ state: "attached" });
        await frames(page); await page.waitForTimeout(300);
        assert.equal((await settled(page, (x) => inside(x, x.said), "loaded once more")).news, null, "seen: no row again");
        // A value that cannot be read, or names nothing there is: none, and no error.
        for (const bad of ["{", "5", JSON.stringify(["answer:nobody", 7, null]), "x".repeat(5000)]) {
          await page.evaluate((v: string) => sessionStorage.setItem("atrium.chat.news", v), bad);
          await page.reload(); await page.waitForLoadState("networkidle");
          await page.getByText("庚的回答第 30 行").waitFor({ state: "attached" });
          await frames(page); await page.waitForTimeout(200);
          assert.equal((await settled(page, (x) => inside(x, x.said), `kept ${bad.slice(0, 20)}`)).news, null, bad.slice(0, 20));
        }
      }
      // One more to an earlier request, not looked at; another tab opened then has no row (it was there when that tab was loaded).
      for (const page of pages) { await page.getByRole("button", { name: "↓ 最新" }).click(); await settled(page, (x) => x.fromEnd <= 8, "at its end"); }
      o.hub.instruct("辛：又一件給 Shop");
      await o.hub.giveToTeam(dana.id, "shop", "使用者說：又一件");
      await deskAnswers("辛 已轉給 Shop 的團隊。");
      o.hub.instruct("壬：真的最後一句");
      await deskAnswers(lines(30, "壬的回答"));
      await teamAnswers("辛做完了");
      for (const page of pages) {
        await settled(page, (x) => x.news?.text === "較早的要求有新回答", "the row, in the tab that was open");
        const other = await page.context().newPage();
        other.on("pageerror", (e: Error) => errors.push(e.message));
        await go(other, `${o.url}/app1#chat`);
        await other.getByText("壬的回答第 30 行").waitFor({ state: "attached" });
        await frames(other); await other.waitForTimeout(300);
        assert.equal((await settled(other, (x) => inside(x, x.said), "a new tab")).news, null, "a new tab: no row");
        await other.close();
      }
      assert.deepEqual(errors, []);
    });
    for (const page of pages) await page.context().close();
  } finally {
    await o.close();
  }
});

// o8. The user lost a list: the desk had passed one request to a post twice, the long list came back first and a word came after it,
// and under one request only the newest answer was drawn (the list was in 更早的 N 則進度). An answer that says something stays out.
test("/app1, a long answer and then a short one under the same request (1440 and 390): both are drawn, the long one above, nothing to press; so too once loaded again; whom it was passed to stays folded", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
    for (let i = 1; i <= 3; i++) { o.hub.instruct(`更早的第 ${i} 句`); await deskAnswers(lines(4, `更早第 ${i} 句的回答`)); }
    o.hub.createPost(dana.id, "LINE", "Keep LINE for me.", "助理");
    const pages: any[] = [], errors: string[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("console", (m: any) => { if (m.type() === "error" && !/favicon/.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.getByText("更早第 3 句的回答第 4 行").waitFor();
      pages.push(page);
    }
    // Said from the page; the desk gives the post two things while it is on it.
    await pages[1].getByPlaceholder("說一件要做的事…").fill("請 LINE 崗位整理班級清單");
    await pages[1].getByRole("button", { name: "交辦" }).click();
    await until(() => !!busy(dana.id), "the desk is on it");
    await o.hub.giveToPost(dana.id, "LINE", "使用者要一份班級清單");
    const post = o.hub.managerOf(o.hub.offices.find((x) => x.name === "LINE")!.id)!, postAgent = o.adapters.at(-1)!;
    await o.hub.giveToPost(dana.id, "LINE", "另外查下週有沒有新班");
    await deskAnswers("已轉給 LINE 崗位。");
    const postAnswers = async (text: string, desk: string) => {
      await until(() => !!busy(post.id), "the post is on it");
      const was = busy(post.id);
      o.hub.answerUser(post.id, text); postAgent.finish();
      await until(() => !!busy(dana.id) && busy(post.id) !== was, "the post's answer is with the desk");
      await deskAnswers(desk);
    };
    await postAnswers(lines(45, "原文"), lines(45, "班級清單"));
    await postAnswers("原文：還有一班下週才開。", "補充：還有一班下週才開。");
    const look = (page: any) => page.evaluate(() => {
      const list = document.querySelector(".chat") as HTMLElement, lb = list.getBoundingClientRect();
      const rows = [...list.querySelectorAll(".msg")] as HTMLElement[], top = (x: string) => { const e = rows.filter((r) => r.innerText.includes(x)).at(-1); return e ? Math.round(e.getBoundingClientRect().top - lb.top) : null; };
      return { said: top("請 LINE 崗位整理班級清單"), list: top("班級清單第 1 行"), end: top("班級清單第 45 行"), more: top("補充：還有一班下週才開。"), passed: rows.filter((r) => r.innerText.includes("使用者要一份班級清單")).length,
        fold: rows.filter((r) => r.matches(".fold")).map((r) => r.innerText.trim()), height: Math.round(lb.height), sideways: list.scrollWidth > list.clientWidth };
    });
    const right = async (page: any, what: string) => {
      let m: any;
      await soon(async () => { m = await look(page); return m.more !== null && m.list !== null; }, () => `${what}: ${JSON.stringify(m)}`);
      assert.ok(m.said < m.list && m.list < m.more, `${what}: the request, the list under it, the word after the list ${JSON.stringify(m)}`);
      assert.equal(m.end, m.list, `${what}: the whole list is one answer`);
      assert.deepEqual([m.passed, m.fold.at(-1), m.sideways], [0, "更早的 5 則進度", false], `${what}: whom it was passed to, the line of progress and the two reports in the desk's words are the row; the answers are not counted in it ${JSON.stringify(m)}`);
      // o6: what the user said last is where reading starts.
      assert.ok(m.said >= 0 && m.said < m.height, `${what}: what the user said last is in sight ${JSON.stringify(m)}`);
    };
    const there = (page: any) => page.locator(".chat .msg").filter({ hasText: "補充：還有一班下週才開。" }).last().waitFor({ state: "attached" });
    for (const page of pages) { await there(page); await right(page, `open, ${page.viewportSize().width}`); }
    for (const page of pages) { await page.reload(); await page.waitForLoadState("networkidle"); await there(page); await right(page, `loaded again, ${page.viewportSize().width}`); }
    if (process.env.ATRIUM_SHOT) await pages[1].screenshot({ path: `${process.env.ATRIUM_SHOT}/o8-390.png` });
    assert.deepEqual(errors, []);
  } finally {
    await o.close();
  }
});

// o9. A line of 現況 (a button right over the conversation) leaves only that office's conversation drawn: everything else the user
// said and was told is gone from the page, and a few small words in 現況 were all that said so.
test("/app1, 現況's line of an office pressed (1440 and 390): a row over the conversation says only that office's is shown; 看全部 brings all back and the row is gone; loaded again, it is all of it", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id });
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    o.hub.instruct("今天有什麼事"); await deskAnswers("今天沒有別的事。");
    o.hub.instruct("請 Shop 修購物車");
    await o.hub.giveToTeam(dana.id, "shop", "使用者說：修購物車");
    await deskAnswers("已轉給 Shop 的團隊。");
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage(), errors: string[] = [], why = `at ${width}`;
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("console", (m: any) => { if (m.type() === "error" && !/favicon/.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      const chat = page.getByRole("group", { name: "和前台的對話" }), row = page.locator(".onlyone"), line = page.locator(".nowline").filter({ hasText: "Shop" });
      await chat.getByText("今天沒有別的事。").waitFor();
      assert.equal(await row.count(), 0, `${why}: no row while all of it is drawn`);
      // The lines stand off the conversation.
      const [lb, cb] = [await line.boundingBox(), await chat.boundingBox()];
      assert.ok(cb.y - (lb.y + lb.height) >= 12, `${why}: ${JSON.stringify([lb, cb])}`);
      await line.click();
      await row.waitFor();
      assert.equal((await row.locator("span").innerText()).trim(), "只看 Shop 的對話，其他的沒有顯示", why);
      assert.deepEqual([await chat.getByText("今天沒有別的事。").count(), await chat.getByText("今天有什麼事").count(), await chat.getByText("使用者說：修購物車").count()], [0, 0, 1], `${why}: only what is with Shop`);
      const all = row.getByRole("button", { name: "看全部", exact: true }), [rb, bb, cb2] = [await row.boundingBox(), await all.boundingBox(), await chat.boundingBox()];
      assert.ok(bb.height >= 44 && rb.x >= 0 && rb.x + rb.width <= width && rb.y + rb.height <= cb2.y && await noSideways(page), `${why}: a finger high, over the conversation, nothing wider than the screen ${JSON.stringify([rb, bb, cb2])}`);
      await all.click();
      await chat.getByText("今天沒有別的事。").waitFor();
      assert.deepEqual([await row.count(), await chat.getByText("今天有什麼事").count()], [0, 1], `${why}: all of it again, the row gone`);
      // What the user said last is where it rests (o6), in sight.
      await soon(async () => chat.evaluate((e: Element) => { const said = [...e.querySelectorAll(".msg.me")].at(-1)!.getBoundingClientRect(), b = e.getBoundingClientRect(); return said.top >= b.top - 1 && said.bottom <= b.bottom + 1; }), () => `${why}: what was said last is in sight`);
      // Pressed again and the page loaded again: all of it, no row.
      await line.click();
      await row.waitFor();
      if (width === 390 && process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/o9-390.png` });
      await page.reload(); await page.waitForLoadState("networkidle");
      await chat.getByText("今天沒有別的事。").waitFor();
      assert.equal(await row.count(), 0, `${why}: loaded again`);
      assert.deepEqual(errors, [], why);
    }
  } finally {
    await o.close();
  }
});

// The row 較早的要求有新回答 stood at the conversation's lower left, over 回覆 under the newest answer when the page was at its end (390).
// And a sentence sent from up at an earlier answer was left out of sight.
test("/app1, 較早的要求有新回答 with the page at its end (1440 and 390): 回覆 under the newest answer is whole and can be pressed, the row too; a sentence sent from up at the earlier answer is in sight", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)!;
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
    for (let i = 1; i <= 3; i++) { o.hub.instruct(`更早的第 ${i} 句`); await deskAnswers(lines(6, `更早第 ${i} 句的回答`)); }
    o.hub.instruct("甲：請 Shop 做甲這件事");
    await o.hub.giveToTeam(dana.id, "shop", "使用者說：做甲這件事");
    await deskAnswers("甲 已轉給 Shop 的團隊。");
    // Between them, more than a screen of other talk: 甲's answer, when it comes, is out of sight from the end.
    for (let i = 1; i <= 3; i++) { o.hub.instruct(`中間的第 ${i} 句`); await deskAnswers(lines(12, `中間第 ${i} 句的回答`)); }
    o.hub.instruct("乙：另一件小事");
    await deskAnswers("乙：好，記下了。");
    const pages: any[] = [], errors: string[] = [];
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("console", (m: any) => { if (m.type() === "error" && !/favicon/.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      await page.getByText("乙：好，記下了。").waitFor();
      pages.push(page);
    }
    // 甲 is answered: above, out of sight; the page is at its end, where 乙's short answer and its 回覆 are.
    o.hub.answerUser(rin.id, lines(8, "甲做完了")); rinAgent.finish();
    await until(() => !!busy(dana.id), "the answer is with the desk");
    await deskAnswers(`Shop 回報：${lines(8, "甲做完了")}`);
    const box = (l: any) => l.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]; });
    const within = (a: number[], b: number[]) => a[0] >= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] <= b[3], apart = (a: number[], b: number[]) => a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2];
    for (const page of pages) {
      const why = `at ${page.viewportSize().width}`, chat = page.getByRole("group", { name: "和前台的對話" });
      const row = chat.getByRole("button", { name: "較早的要求有新回答", exact: true }), reply = chat.locator(".msg").filter({ hasText: "乙：好，記下了。" }).getByRole("button", { name: "回覆", exact: true });
      await row.waitFor();
      const said = chat.locator(".msg.me").last();
      const [list, r, rep, me] = [await box(chat), await box(row), await box(reply), await box(said)];
      assert.ok(r[1] - r[0] >= 44 && within(r, list) && r[0] - list[0] <= 24, `${why}: the row, a finger high, over the conversation's top ${JSON.stringify([r, list])}`);
      assert.ok(within(rep, list) && apart(rep, r), `${why}: 回覆 whole in the conversation, the row not over it ${JSON.stringify([rep, r, list])}`);
      assert.ok(within(me, list) && apart(me, r), `${why}: what the user said last, whole, the row not over it ${JSON.stringify([me, r, list])}`);
      assert.ok(await noSideways(page), why);
      if (page.viewportSize().width === 390 && process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/top-390.png` });
      // Pressed for real (a press that something else took would fail): the reply's box opens; put away again.
      await reply.click({ timeout: 5000 });
      await chat.getByPlaceholder("回覆…").waitFor();
      await chat.getByRole("button", { name: "取消", exact: true }).click();
      await reply.waitFor();
      // The row, pressed: at that answer, and gone.
      await row.click({ timeout: 5000 });
      const answer = chat.locator(".msg").filter({ hasText: "甲做完了第 1 行" }).last();
      await soon(async () => { const [a, l] = [await box(answer), await box(chat)]; return a[0] >= l[0] && a[0] < l[1] && await row.count() === 0; }, () => `${why}: at the answer, the row gone`);
      // Said from there: the sentence is in sight, whole.
      const text = `丙：在上面送出的一句（${page.viewportSize().width}）`;
      await page.getByPlaceholder("說一件要做的事…").fill(text);
      await page.getByRole("button", { name: "交辦" }).click();
      const mine = chat.locator(".msg.me").filter({ hasText: text });
      await mine.waitFor({ state: "attached" });
      let seen: any;
      await soon(async () => { seen = [await box(mine), await box(chat)]; return within([seen[0][0], seen[0][1], seen[1][2], seen[1][3]], seen[1]); }, () => `${why}: what was just sent is in sight ${JSON.stringify(seen)}`);
      danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done with it");
    }
    assert.deepEqual(errors, []);
  } finally {
    await o.close();
  }
});

// The row made room for itself whenever it came, also with the page at its end: what was 45px from the end then had 回覆 under the newest
// answer cut by the conversation's lower edge, and 最新 beside it. (The earlier tests had a screen of talk between the two requests.)
test("/app1, 較早的要求有新回答 comes while the page is at its end, the earlier request right above the last (1440 and 390): nothing moves, 回覆 is whole and can be pressed, no 最新; a far one and the one right above are 2 則; words of the user's as wide as the page, at the top with a long answer under them, come down whole under the row", async (t) => {
  const b = await browser(t);
  if (!b) return;
  const o = await office({ noKai: true });
  try {
    const shop = o.hub.offices.find((x) => x.name === "Shop")!;
    const dana = await o.hub.hire({ platform: "claude", role: "desk", name: "Dana" }), danaAgent = o.adapters.at(-1)!;
    const rin = await o.hub.hire({ platform: "claude", role: "manager", name: "Rin", office: shop.id }), rinAgent = o.adapters.at(-1)!;
    const busy = (id: string) => o.hub.snapshot().employees.find((e) => e.id === id)?.currentTaskId;
    const deskAnswers = async (text: string) => { o.hub.answerUser(dana.id, text); danaAgent.finish(); await until(() => !busy(dana.id), "the desk is done"); };
    const teamAnswers = async (text: string) => {
      const was = busy(rin.id);
      o.hub.answerUser(rin.id, text); rinAgent.finish();
      await until(() => !!busy(dana.id) && busy(rin.id) !== was, "the answer is with the desk");
      await deskAnswers(`Shop 回報：${text}`);
    };
    const toTeam = async (name: string) => { o.hub.instruct(`${name}：請 Shop 做${name}這件事`); await o.hub.giveToTeam(dana.id, "shop", `使用者說：做${name}這件事`); await deskAnswers(`${name} 已轉給 Shop 的團隊。`); };
    const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what}第 ${i + 1} 行`).join("\n\n");
    const errors: string[] = [];
    const box = (l: any) => l.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.left), Math.round(r.right)]; });
    const within = (a: number[], b: number[]) => a[0] >= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] <= b[3], apart = (a: number[], b: number[]) => a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2];
    // (At each width: an answer as long as leaves the page at its end with the last request's words in sight.)
    for (const [width, height, n] of [[1440, 900, 14], [390, 844, 10]]) {
      const why = `at ${width}`, w = String(width);
      // 遠: far above. Then talk, then 近, then what is said last: 近's answer will come right above it.
      await toTeam(`遠${w}`);
      for (let i = 1; i <= 2; i++) { o.hub.instruct(`中間${w}的第 ${i} 句`); await deskAnswers(lines(14, `中間${w}第 ${i} 句的回答`)); }
      await toTeam(`近${w}`);
      o.hub.instruct(`末${w}：最後說的這一句`);
      await deskAnswers(lines(n, `末${w}的回答`));
      const page = await (await b.newContext({ viewport: { width, height } })).newPage();
      page.on("pageerror", (e: Error) => errors.push(e.message));
      page.on("console", (m: any) => { if (m.type() === "error" && !/favicon/.test(m.location().url ?? "")) errors.push(`${m.text()} ${m.location().url}`); });
      await signIn(page, o);
      await go(page, `${o.url}/app1#chat`);
      const chat = page.getByRole("group", { name: "和前台的對話" }), row = chat.getByRole("button", { name: /^較早的要求有/ }), latest = chat.getByRole("button", { name: "↓ 最新", exact: true });
      const reply = chat.locator(".msg").filter({ hasText: `末${w}的回答第 ${n} 行` }).getByRole("button", { name: "回覆", exact: true }), said = chat.locator(".msg.me").last().locator(".bub");
      await reply.waitFor();
      const at = () => chat.evaluate((e: Element) => [Math.round(e.scrollTop), Math.round(e.scrollHeight - e.clientHeight - e.scrollTop)]);
      await frames(page);
      const [top0, end0] = await at(), list0 = await box(chat), under0 = list0[1] - (await box(reply))[1];
      let list = list0;
      assert.ok(end0 <= 1 && within(await box(reply), list) && within(await box(said), list) && await latest.count() === 0, `${why}: before: at its end, the words and 回覆 in sight ${JSON.stringify([top0, end0, await box(reply), await box(said), list])}`);
      // The far one is answered: the row, 1; nothing moves.
      await teamAnswers(`遠${w}做完了`);
      await chat.getByRole("button", { name: "較早的要求有新回答", exact: true }).waitFor();
      // The one right above is answered: 2 則 (its end may show under the row: that is not having seen it); nothing moves.
      await teamAnswers(lines(3, `近${w}做完了`));
      await chat.getByRole("button", { name: "較早的要求有 2 則新回答", exact: true }).waitFor({ timeout: 8000 }).catch(async (e: Error) => { throw new Error(`${why}: no 2 則: ${JSON.stringify({ at: await at(), list: await box(chat), said: await box(said), near: await box(chat.locator(".msg").filter({ hasText: `近${w}做完了第 1 行` }).last()), rows: await chat.getByRole("button").allInnerTexts() })} ${e.message.slice(0, 80)}`); });
      await frames(page);
      // (The conversation itself grows and shrinks as the team's lines of work go and its answers come, and 現況 above it loses a line:
      // where it is, is told from its end and from where 回覆 stands over the conversation's lower edge.)
      list = await box(chat);
      const [top1, end1] = await at(), [r, rep, me] = [await box(row), await box(reply), await box(said)];
      assert.ok(end1 <= 1 && Math.abs((list[1] - rep[1]) - under0) <= 1, `${why}: it has not moved: ${JSON.stringify({ before: [top0, end0, under0], after: [top1, end1, list[1] - rep[1]] })}`);
      assert.ok(within(rep, list) && apart(rep, r) && within(me, list) && apart(me, r), `${why}: 回覆 and what was said last whole, the row over neither ${JSON.stringify({ rep, me, r, list })}`);
      assert.equal(await latest.count(), 0, `${why}: no 最新`);
      console.log(`ADJACENT ${width}: from end ${end0} -> ${end1}, 回覆 above the lower edge ${under0} -> ${list[1] - rep[1]}, 回覆 ${rep[0]}–${rep[1]}, list ${list[0]}–${list[1]}, row ${r[0]}–${r[1]}`);
      if (width === 390 && process.env.ATRIUM_SHOT) await page.screenshot({ path: `${process.env.ATRIUM_SHOT}/adjacent-390.png` });
      await reply.click({ timeout: 5000 });
      await chat.getByPlaceholder("回覆…").waitFor();
      await chat.getByRole("button", { name: "取消", exact: true }).click();
      // Loaded again: still 2 則, still at its end with 回覆 whole.
      await page.reload(); await page.waitForLoadState("networkidle");
      await chat.getByRole("button", { name: "較早的要求有 2 則新回答", exact: true }).waitFor();
      await frames(page);
      assert.ok((await at())[1] <= 1 && within(await box(reply), await box(chat)), `${why}: loaded again ${JSON.stringify([await at(), await box(reply)])}`);
      // Seen, both: the row is gone.
      await row.click(); await frames(page);
      if (await row.count()) { await row.click(); await frames(page); }
      await soon(async () => await row.count() === 0, () => `${why}: the row is gone once both were in sight`);
      // Words as wide as the page, eight lines of them, and 40 lines of answer: they rest at the top. An earlier request's answer comes: they are whole under the row.
      await toTeam(`後${w}`);
      // (Drawn while it is the last request's own, so it is no news later.)
      await chat.getByText(`後${w} 已轉給 Shop 的團隊。`).waitFor({ state: "attached" }); await frames(page);
      const wide = Array.from({ length: 8 }, (_, i) => `寬${w}第 ${i + 1} 行：${"這一行很長".repeat(3)}`).join("\n");
      await page.getByPlaceholder("說一件要做的事…").fill(wide);
      await page.getByRole("button", { name: "交辦" }).click();
      await until(() => !!busy(dana.id), "the desk is on it");
      await deskAnswers(lines(40, `寬${w}的回答`));
      await chat.getByText(`寬${w}的回答第 40 行`).waitFor({ state: "attached" });
      const mine = chat.locator(".msg.me").filter({ hasText: `寬${w}第 8 行` }).locator(".bub");
      let rest: any;
      await soon(async () => { rest = [await box(mine), await box(chat)]; return rest[0][0] >= rest[1][0] && rest[0][0] - rest[1][0] <= 40; }, () => `${why}: the wide words rest at the top ${JSON.stringify(rest)}`);
      await teamAnswers(`後${w}做完了`);
      await chat.getByRole("button", { name: "較早的要求有新回答", exact: true }).waitFor();
      let seen: any;
      await soon(async () => { seen = { me: await box(mine), r: await box(row), list: await box(chat) }; return seen.me[0] >= seen.list[0] && seen.me[1] <= seen.list[1] && apart(seen.me, seen.r); }, () => `${why}: the wide words are whole, the row not over them ${JSON.stringify(seen)}`);
      if (seen.me[2] < seen.r[3]) assert.ok(seen.me[0] - seen.r[1] >= 0 && seen.me[0] - seen.r[1] <= 10, `${why}: right under the row, no further ${JSON.stringify(seen)}`);
      assert.ok(await noSideways(page), why);
      await page.context().close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await o.close();
  }
});
