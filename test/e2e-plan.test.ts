// A plan that clashes with what landed before it: said on its card, in its view and over its change, and resolved by one press.
// In a real browser against a real hub (fake agents, throwaway data): see test/e2e.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hub } from "../src/hub/hub.ts";
import { commitAll, git, headOf, tryGit } from "../src/hub/git.ts";
import { tmp } from "./repo.ts";
import { PAGE, moved, office, browser, go, signIn, until, floorOf, rightOf } from "./e2e.ts";

// Its own time: some 60 steps in two browsers, each through the hub in this process, whose git runs
// synchronously. Alone it takes about 5 s; in the whole npm test, beside the other files, about 50 s
// (it was 110–350 s, with every step moving and none stuck, while it shared a file with the other
// browser tests and npm's PATH slowed every git: see scripts/test.mjs). It keeps the room it was given
// then, past the 300 s each test has. Each wait keeps its own limit (20–60 s), so one that truly hangs
// still fails there.
test("/app conflict flow: landing plan A pushes plan B conflict to 待辦/詳情/改動, one-click 解衝突 resolves & auto-reruns gate, 390px phone stays clean", { timeout: 600_000 }, async (t) => {
  const o = await office({ noKai: true });
  let deskCtx: any;
  let mobCtx: any;
  try {
    o.hub.updateSettings({ independentChecks: false, language: "zh-TW" });
    const shopOffice = o.hub.offices.find((x) => x.name === "Shop")!;
    const lead = await o.hub.hire({ platform: "codex", role: "manager", name: "Nadia", office: shopOffice.id, cwd: o.shop });
    const worker = await o.hub.hire({ platform: "claude", name: "Mika", office: shopOffice.id, cwd: o.shop });
    const leadAdapter = o.adapters[0], workerAdapter = o.adapters[1];
    const waitDone = (p: ReturnType<Hub["snapshot"]>["plans"][number]) => until(() => p.status === "done", `plan ${p.title} did not finish (status=${p.status})`, 60_000);

    // Two done plans modifying the same file a.txt; Plan B carries a gate so auto-rerunGate is exercised after resolve.
    o.hub.submitPlan(lead.id, "計畫甲", [{ id: "a1", to: "Mika", title: "改 a.txt (A)", body: "edit", accept: ["ok"] }]);
    const planA = o.hub.snapshot().plans[0];
    o.hub.resolvePlan(planA.id, true);
    writeFileSync(join(worker.worktree!, "a.txt"), "from plan A\n");
    o.hub.reportDone(worker.id, "done A");
    workerAdapter.finish();
    await waitDone(planA);

    o.hub.submitPlan(lead.id, "計畫乙", [{ id: "b1", to: "Mika", title: "改 a.txt (B)", body: "edit", accept: ["ok"] }], "true");
    const planB = o.hub.snapshot().plans[1];
    o.hub.resolvePlan(planB.id, true);
    writeFileSync(join(worker.worktree!, "a.txt"), "from plan B\n");
    o.hub.reportDone(worker.id, "done B");
    workerAdapter.finish();
    await waitDone(planB);
    while (lead.currentTaskId) leadAdapter.finish();
    // Warm clash & deskBranches caches before browser opens so initial /api/needs doesn't block under parallel npm test load.
    o.hub.planClashes(planA);
    o.hub.planClashes(planB);
    void o.hub.deskBranches;

    const b = await browser(t);
    if (!b) return;
  if (!moved(t, "needs", "plan")) return;
    const openAt = async (width: number, height: number, phone = false) => {
      const ctx = await b.newContext({ viewport: { width, height }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      await signIn(page, o);
      const errors: string[] = [];
      page.on("pageerror", (e: Error) => errors.push(e.message));
      return { ctx, page, errors };
    };

    // 1. Desktop 1440×900: land Plan A from 待辦; Plan B automatically flips to conflict card via SSE without pressing Plan B's merge.
    const desk = await openAt(1440, 900);
    deskCtx = desk.ctx;
    await go(desk.page, `${o.url}${PAGE}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const cardA = rightOf(desk.page).getByRole("article").filter({ hasText: "計畫甲" });
    const cardB = rightOf(desk.page).getByRole("article").filter({ hasText: "計畫乙" });
    // The line above a plan's change and above its items when it clashes with the checkout, and the plan's own buttons under it.
    const clashOf = (page: any) => page.getByRole("group", { name: "衝突", exact: true }), actsOf = (page: any) => page.getByRole("group", { name: "計畫的動作", exact: true });
    const resolveIn = (l: any) => l.getByRole("button", { name: "解衝突", exact: true });
    try {
      await cardA.waitFor({ timeout: 60_000 });
    } catch (err) {
      // What the page shows instead, to say why (the mark that covers it while it starts, the columns).
      const diag = await desk.page.evaluate(() => document.body.innerText.slice(0, 900)).catch((e: any) => String(e));
      const nr = await desk.page.request.get(`${o.url}/api/needs`).then(async (r: any) => ({ status: r.status(), body: (await r.text()).slice(0, 400) })).catch((e: any) => String(e));
      console.error("[conflict diag]", JSON.stringify({ diag, nr, errors: desk.errors }));
      throw err;
    }
    await cardB.waitFor({ timeout: 60_000 });
    await cardA.getByRole("button", { name: "合併", exact: true }).click();
    await cardA.waitFor({ state: "detached", timeout: 40_000 });

    // Plan B card proactively updates to conflict state with filename, 解衝突 button, and no 合併 button.
    await cardB.getByText("有衝突", { exact: true }).waitFor({ timeout: 40_000 });
    assert.match(await cardB.textContent() ?? "", /a\.txt/);
    assert.equal(await cardB.getByRole("button", { name: /合併/ }).count(), 0, "Merge hidden on conflicted plan card");
    await resolveIn(cardB).waitFor();

    // 2. Open full diff view (看改動) and plan detail view (回到計畫): both list a.txt, offer 解衝突, and hide 合併.
    await cardB.getByRole("link", { name: "看改動" }).click();
    await clashOf(desk.page).waitFor({ timeout: 20_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /a\.txt/);
    await resolveIn(clashOf(desk.page)).waitFor();

    await desk.page.getByRole("button", { name: "回到計畫", exact: true }).click();
    await actsOf(desk.page).waitFor({ timeout: 20_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /a\.txt/);
    assert.equal(await actsOf(desk.page).getByRole("button", { name: /合併/ }).count(), 0, "Merge hidden in conflicted plan detail");
    await resolveIn(actsOf(desk.page)).waitFor();

    // 3. Phone 390×844: conflict card and plan detail show filename & reason, buttons >= 44px, no sideways scroll.
    const mob = await openAt(390, 844, true);
    mobCtx = mob.ctx;
    await go(mob.page, `${o.url}${PAGE}#needs`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const mobCardB = floorOf(mob.page).getByRole("article").filter({ hasText: "計畫乙" });
    await resolveIn(mobCardB).waitFor({ timeout: 60_000 });
    const high = (l: any) => l.evaluate((e: Element) => e.getBoundingClientRect().height);
    const mobCardMetrics = { scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth), text: await mobCardB.textContent() ?? "", btnH: await high(resolveIn(mobCardB)) };
    assert.ok(mobCardMetrics.scroll <= 390, `phone needs scrollWidth=${mobCardMetrics.scroll}`);
    assert.match(mobCardMetrics.text, /a\.txt/);
    assert.ok(mobCardMetrics.btnH >= 44, `phone resolve button height=${mobCardMetrics.btnH}`);

    await mobCardB.getByRole("link", { name: "看改動" }).click();
    await clashOf(mob.page).waitFor({ timeout: 20_000 });
    await mob.page.getByRole("button", { name: "回到計畫", exact: true }).click();
    await resolveIn(actsOf(mob.page)).waitFor({ timeout: 20_000 });
    const mobPlanMetrics = {
      scroll: await mob.page.evaluate(() => document.documentElement.scrollWidth),
      b1: await high(clashOf(mob.page).getByRole("button").first()), b2: await high(resolveIn(actsOf(mob.page))), text: await clashOf(mob.page).textContent() ?? "",
    };
    assert.ok(mobPlanMetrics.scroll <= 390, `phone plan scrollWidth=${mobPlanMetrics.scroll}`);
    assert.match(mobPlanMetrics.text, /a\.txt/);
    assert.ok(mobPlanMetrics.b1 >= 44 && mobPlanMetrics.b2 >= 44, `phone plan buttons ${mobPlanMetrics.b1}/${mobPlanMetrics.b2}`);
    assert.deepEqual(mob.errors, []);
    await mob.ctx.close();
    mobCtx = undefined;

    // 4. Click 解衝突 on desktop: switches to 解衝突中… (disabled), then after branch resolves & turn ends, auto-reruns gate and restores 合併.
    await resolveIn(actsOf(desk.page)).click();
    await actsOf(desk.page).getByRole("button", { name: "解衝突中…", exact: true, disabled: true }).waitFor({ timeout: 40_000 });
    assert.match(await clashOf(desk.page).textContent() ?? "", /Nadia/);
    await cardB.getByText("解衝突中", { exact: true }).waitFor({ timeout: 40_000 });
    await cardB.getByRole("button", { name: "解衝突中…", exact: true, disabled: true }).waitFor();

    // Resolve Plan B branch against shop's HEAD in a scratch worktree and end Nadia's turn.
    const head = headOf(o.shop);
    const scratch = join(tmp("atrium-e2e-fix-"), "w");
    git(o.shop, ["worktree", "add", "-q", scratch, planB.branch!]);
    tryGit(scratch, ["merge", "--no-edit", head]);
    writeFileSync(join(scratch, "a.txt"), "from plan A + plan B\n");
    commitAll(scratch, "resolve conflict");
    git(o.shop, ["worktree", "remove", "--force", scratch]);

    o.hub.reportDone(lead.id, "resolved");
    leadAdapter.finish();
    await waitDone(planB);

    // SSE pushes updated clean state: 合併 button reappears in both 待辦 and 計畫詳情 (confirm shows 確定合併).
    await cardB.getByRole("button", { name: "合併", exact: true }).waitFor({ timeout: 40_000 });
    const mergeBtn = actsOf(desk.page).getByRole("button", { name: "合併", exact: true });
    await mergeBtn.waitFor({ timeout: 40_000 });
    await mergeBtn.click();
    await actsOf(desk.page).getByRole("button", { name: "確定合併", exact: true }).waitFor();
    assert.deepEqual(desk.errors, []);
  } finally {
    await mobCtx?.close().catch(() => {});
    await deskCtx?.close().catch(() => {});
    await o.close();
  }
});
