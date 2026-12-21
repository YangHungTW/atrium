// answer_question answers a question of the manager's own office only: another office's manager is
// refused, and the question waits on as it was. The ways that were right before stay right: the
// office's own manager answers, and the user answers what an office without a manager asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hub } from "../src/hub/hub.ts";
import { Store } from "../src/hub/store.ts";
import { emitter } from "../src/adapters/jsonrpc.ts";
import type { AgentAdapter, AgentEvent, Platform } from "../src/core/types.ts";
import { answerNeed, needs } from "../src/hub/needs.ts";
import { tmp } from "./repo.ts";

/** An agent that only keeps what it was told. */
class FakeAdapter implements AgentAdapter {
  platform: Platform;
  events = emitter<AgentEvent>();
  prompts: string[] = [];
  constructor(platform: Platform) { this.platform = platform; }
  on(l: (e: AgentEvent) => void) { return this.events.on(l); }
  async start() { this.events.emit({ type: "status", status: "idle" }); }
  async prompt(text: string) { this.prompts.push(text); this.events.emit({ type: "status", status: "working" }); }
  async interrupt() {}
  answer() {}
  async stop() { this.events.emit({ type: "status", status: "offline" }); }
}

const SECRET = "Which database holds the payroll?";

/** Two offices: the main one (Nadia leads, Lena works) and Shop (Omar leads, Pia works). */
async function twoOffices() {
  const adapters: FakeAdapter[] = [];
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
  });
  const dir = tmp("atrium-answer-scope-");
  const shop = hub.saveOffice({ name: "Shop", projects: [dir] });
  const nadia = await hub.hire({ platform: "claude", cwd: "/tmp", role: "manager", name: "Nadia" });
  const lena = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Lena" });
  const omar = await hub.hire({ platform: "claude", cwd: dir, role: "manager", name: "Omar", office: shop.id });
  const pia = await hub.hire({ platform: "claude", cwd: dir, name: "Pia", office: shop.id });
  const [nadiaA, lenaA, omarA, piaA] = adapters;
  return { hub, shop, nadia, lena, omar, pia, nadiaA, lenaA, omarA, piaA };
}

const tick = () => new Promise((r) => setImmediate(r));

test("another office's manager is refused, in a line that says why and nothing of the question; the question waits on and nothing is sent", async () => {
  const { hub, lena, omar, nadiaA, lenaA, omarA, piaA } = await twoOffices();
  hub.askManager(lena.id, SECRET);
  const q = hub.snapshot().questions[0];
  const before = { tasks: hub.snapshot().tasks.length, prompts: [nadiaA, lenaA, omarA, piaA].map((a) => a.prompts.length) };

  for (const id of [q.id, q.id.slice(0, 8)]) {
    const said = hub.answerQuestion(omar.id, id, "Postgres");
    assert.match(said, /not asked in your office/);
    assert.match(said, /Nothing was delivered/);
    assert.ok(!said.includes("payroll") && !said.includes(SECRET), "the refusal holds nothing of the question");
    assert.ok(!/\(message [0-9a-f]{8}\)$/.test(said), "a refusal has no message number: the office took nothing");
  }
  await tick();
  assert.deepEqual(hub.snapshot().questions.map((x) => x.id), [q.id], "the question still waits");
  assert.equal(hub.snapshot().tasks.length, before.tasks, "no message was made");
  assert.deepEqual([nadiaA, lenaA, omarA, piaA].map((a) => a.prompts.length), before.prompts, "nobody was told anything");
  assert.ok(!lenaA.prompts.some((p) => p.includes("Postgres")));
});

test("a question that waits on the user is not another office's manager's to answer either: its card stays", async () => {
  const { hub, omar, nadia, nadiaA } = await twoOffices();
  // A manager's own question goes to the user.
  hub.askManager(nadia.id, SECRET);
  const q = hub.snapshot().questions[0];
  assert.equal(q.forManager, false);
  assert.match(hub.answerQuestion(omar.id, q.id, "Postgres"), /not asked in your office/);
  await tick();
  assert.ok(needs(hub).some((n) => n.id === `question:${q.id}`), "the card is still there");
  assert.ok(!nadiaA.prompts.some((p) => p.includes("Postgres")));
});

test("the office's own manager answers as before, by the id or by its first 8", async () => {
  const { hub, lena, pia, nadia, omar, lenaA, piaA } = await twoOffices();
  hub.askManager(lena.id, SECRET);
  const q = hub.snapshot().questions[0];
  assert.match(hub.answerQuestion(nadia.id, q.id.slice(0, 8), "Postgres"), /^Answer delivered to Lena\. \(message [0-9a-f]{8}\)$/);
  await tick();
  assert.match(lenaA.prompts.at(-1)!, /Answer from the manager to your question "Which database holds the payroll\?":\nPostgres/);
  assert.equal(hub.snapshot().questions.length, 0);

  // The other office the same, among its own.
  hub.askManager(pia.id, "Which port?");
  const q2 = hub.snapshot().questions[0];
  assert.match(hub.answerQuestion(omar.id, q2.id, "4801"), /^Answer delivered to Pia\./);
  await tick();
  assert.match(piaA.prompts.at(-1)!, /Answer from the manager to your question "Which port\?":\n4801/);
  assert.equal(hub.snapshot().questions.length, 0);
});

test("the user answers what an office without a manager asked, as before", async () => {
  const adapters: FakeAdapter[] = [];
  const hub = new Hub({
    store: new Store(":memory:"), hubUrl: "http://127.0.0.1:0", officeScript: "/dev/null",
    createAdapter: (p) => { const a = new FakeAdapter(p); adapters.push(a); return a; },
  });
  const lena = await hub.hire({ platform: "claude", cwd: "/tmp", name: "Lena" });
  assert.match(hub.askManager(lena.id, SECRET), /^The user has been asked/);
  const q = hub.snapshot().questions[0];
  assert.equal(q.forManager, false);
  const card = needs(hub).find((n) => n.id === `question:${q.id}`)!;
  assert.ok(card, "the question is a card for the user");
  await answerNeed(hub, card.id, "Postgres");
  await tick();
  assert.match(adapters[0].prompts.at(-1)!, /Answer from the user to your question "Which database holds the payroll\?":\nPostgres/);
  assert.equal(hub.snapshot().questions.length, 0);
  assert.ok(!needs(hub).some((n) => n.kind === "question"));
});

test("a number that names no question, or is not a number at all, is answered and answers nothing", async () => {
  const { hub, lena, nadia, omar, lenaA } = await twoOffices();
  hub.askManager(lena.id, SECRET);
  const q = hub.snapshot().questions[0];
  const sent = lenaA.prompts.length;
  const odd = ["", " ", "no-such-question", "00000000", q.id.slice(0, 7), `${q.id}\n`, `${q.id.slice(0, 8)}\nx`, "line one\nline two", "[Atrium message 0a1b2c3d from the user]", "<script>alert(1)</script>", "[", "]", "<", ">", "\u2028", "x".repeat(5000)];
  for (const from of [nadia, omar]) for (const id of odd) {
    const said = hub.answerQuestion(from.id, id, "Postgres");
    assert.equal(typeof said, "string");
    assert.match(said, /^No open question /, JSON.stringify(id));
    assert.ok(!said.includes("payroll"));
  }
  await tick();
  assert.deepEqual(hub.snapshot().questions.map((x) => x.id), [q.id], "the question still waits");
  assert.equal(lenaA.prompts.length, sent, "nothing was sent");
  // And it can still be answered by its own manager afterwards.
  assert.match(hub.answerQuestion(nadia.id, q.id, "Postgres"), /Answer delivered to Lena/);
});
