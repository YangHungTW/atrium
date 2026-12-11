// The reports column of /app: whose words are reports, their order and pages, what is read, and the tags.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reportsOf, looksLikeScreen, type ReportsInput } from "../src/hub/reports.ts";

const person = (id: string, role: string, officeId?: string) => ({ id, name: id.toUpperCase(), role, platform: "claude", gender: "f", seed: 7, cwd: "/x", status: "idle", createdAt: 1, ...(officeId ? { officeId } : {}) });
const office = (id: string, name: string, more = {}) => ({ id, name, projects: [], ...more });

function input(more: Partial<ReportsInput> = {}): ReportsInput {
  return {
    employees: [person("desk", "desk"), person("lead", "manager", "atrium"), person("post", "manager", "line"), person("dev", "worker", "atrium")],
    offices: [office("main", "main"), office("atrium", "atrium"), office("line", "LINE", { standing: true })],
    tasks: [
      { id: "req", title: "把 /m 改成新設計", createdBy: "user", status: "done", assigneeId: "lead", createdAt: 1, updatedAt: 1 },
      { id: "sub", title: "item 3", createdBy: "lead", forTask: "req", planId: "p1", status: "running", assigneeId: "dev", createdAt: 2, updatedAt: 2 },
      { id: "lead-turn", title: "answer", createdBy: "hub", forTask: "req", status: "running", assigneeId: "lead", createdAt: 3, updatedAt: 3 },
      { id: "rt", title: "Routine: read LINE", createdBy: "routine", report: { routineId: "r1", from: "看 LINE" }, status: "done", assigneeId: "post", createdAt: 4, updatedAt: 4 },
      { id: "ask", title: "a question with a very long title that goes on and on", createdBy: "user", status: "done", assigneeId: "lead", createdAt: 5, updatedAt: 5 },
    ] as never,
    plans: [{ id: "p1", title: "新 UI 第 2 階段：桌機頁 /app", forTask: "req", items: [] }] as never,
    said: [
      { employeeId: "lead", text: "plan is up", at: 100, toUser: true, taskId: "lead-turn" },
      { employeeId: "dev", text: "worker words", at: 110, toUser: true, taskId: "sub" },
      { employeeId: "lead", text: "user to lead", at: 120, toUser: false, fromUser: true },
      { employeeId: "post", text: "605 還沒填", at: 130, toUser: true, taskId: "rt" },
      { employeeId: "desk", text: "交給 atrium 了", at: 140, toUser: true },
      { employeeId: "lead", text: "about the question", at: 150, toUser: true, taskId: "ask" },
      { employeeId: "lead", text: "thinking to itself", at: 160, toUser: false },
    ] as never,
    read: [],
    readBefore: 0,
    ...more,
  } as ReportsInput;
}

test("reports: the words of leads, posts and the desk to the user, newest first; never a worker's, the user's, or what was not meant for the user", () => {
  const { reports, more, unread } = reportsOf(input());
  assert.deepEqual(reports.map((r) => r.text), ["about the question", "交給 atrium 了", "605 還沒填", "plan is up"]);
  assert.equal(more, false);
  assert.equal(unread, 4);
  const r = reports.find((x) => x.text === "605 還沒填")!;
  assert.equal(r.id, "said:130");
  assert.equal(r.office, "LINE");
  assert.equal(r.name, "POST");
  assert.equal(r.seed, 7);
  assert.equal(reports.find((x) => x.name === "DESK")!.office, undefined, "the desk is in no office");
});

test("reports: pages by `before`, and `limit` stays within 1..100", () => {
  const first = reportsOf(input(), { limit: 2 });
  assert.deepEqual(first.reports.map((r) => r.at), [150, 140]);
  assert.equal(first.more, true);
  const next = reportsOf(input(), { limit: 2, before: 140 });
  assert.deepEqual(next.reports.map((r) => r.at), [130, 100]);
  assert.equal(next.more, false);
  assert.equal(reportsOf(input(), { limit: 0 }).reports.length, 4);
  assert.equal(reportsOf(input(), { limit: 1e9 }).reports.length, 4);
});

test("reports: read by its id (POST /api/read) or by being older than readBefore", () => {
  const { reports, unread } = reportsOf(input({ read: ["said:140"], readBefore: 100 }));
  assert.deepEqual(reports.map((r) => [r.at, r.read]), [[150, false], [140, true], [130, false], [100, true]]);
  assert.equal(unread, 2);
});

test("reports: tags are the office, the routine, then the plan or else the request; the desk carries no office; none with one office", () => {
  const by = (at: number) => reportsOf(input()).reports.find((r) => r.at === at)!.tags;
  assert.deepEqual(by(100), ["atrium", "新 UI 第 2 階段：桌機頁 /app"].map((t) => (t.length > 24 ? `${t.slice(0, 23)}…` : t)));
  assert.deepEqual(by(130), ["LINE", "看 LINE"]);
  assert.deepEqual(by(140), []);
  assert.deepEqual(by(150), ["atrium", "a question with a very …"]);
  const alone = reportsOf(input({ offices: [office("main", "main")] as never, employees: [person("lead", "manager")] as never, said: [{ employeeId: "lead", text: "x", at: 1, toUser: true, taskId: "ask" }] as never }));
  assert.deepEqual(alone.reports[0].tags, ["a question with a very …"]);
  for (const r of reportsOf(input()).reports) for (const t of r.tags) assert.ok(t.length <= 24, t);
});

test("reports: a loop of forTask does not hang", () => {
  const loop = input({ tasks: [{ id: "a", title: "A", createdBy: "user", forTask: "b" }, { id: "b", title: "B", createdBy: "user", forTask: "a" }] as never, said: [{ employeeId: "lead", text: "x", at: 1, toUser: true, taskId: "a" }] as never });
  assert.equal(reportsOf(loop).reports.length, 1);
});

test("reports: a scrape of the agent's terminal is no report, though it stays kept", () => {
  const screen = "plans and items. Code stays as it is.\n⏺ Bash(git log -5)\n  ⎿  cf082ff 併入 main\n     … +24 lines (ctrl+o to expand)";
  assert.equal(looksLikeScreen(screen), true);
  assert.equal(looksLikeScreen("  ⎿  Received 1.2MB (200 OK)"), true);
  for (const fine of ["## 結論\n\n**台股今天收 36,814**", "LINE 從上次確認之後沒有新訊息。", "I ran ⏺ in my head"]) assert.equal(looksLikeScreen(fine), false, fine);
  const withScreen = input({ said: [...input().said, { employeeId: "lead", text: screen, at: 170, toUser: true }] as never });
  assert.ok(!reportsOf(withScreen).reports.some((r) => r.at === 170));
  assert.equal(reportsOf(withScreen).unread, 4);
});
