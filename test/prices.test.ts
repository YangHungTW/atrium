import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PRICES, costOf, loadPrices, priceOf } from "../src/hub/prices.ts";
import { tmp } from "./repo.ts";

const day = (d: string) => Date.parse(`${d}T12:00:00Z`);

test("a model is priced by its exact id, or by its id without the thinking level", () => {
  assert.equal(priceOf(DEFAULT_PRICES, "gpt-6.1-sol", day("2026-11-12"))?.output, 10);
  assert.equal(priceOf(DEFAULT_PRICES, "gemini-4-argon-medium", day("2026-11-12"))?.input, 2);
  assert.equal(priceOf(DEFAULT_PRICES, "Gemini-4-Argon-HIGH", day("2026-11-12"))?.input, 2);
});

test("a model the list does not know has no price: nothing is guessed from a similar name", () => {
  assert.equal(priceOf(DEFAULT_PRICES, "gpt-6.1-sol-mini", day("2026-11-12")), undefined);
  assert.equal(priceOf(DEFAULT_PRICES, "claude-opus-5-5-high", day("2026-11-12")), undefined);
  assert.equal(priceOf(DEFAULT_PRICES, undefined), undefined);
});

test("a price that changes on a day applies from that day on", () => {
  assert.equal(priceOf(DEFAULT_PRICES, "gemini-4-argon", day("2026-11-30"))?.input, 2);
  assert.equal(priceOf(DEFAULT_PRICES, "gemini-4-argon", day("2026-12-01"))?.input, 4);
  assert.equal(priceOf(DEFAULT_PRICES, "gemini-3.8-flash", day("2026-12-31"))?.output, 3.75);
  assert.equal(priceOf(DEFAULT_PRICES, "gemini-3.8-flash", day("2027-01-01"))?.output, 7.5);
  // the order the entries are written in does not matter
  const list = { m: [{ from: "2027-01-01", input: 3, cached: 0, output: 0 }, { input: 1, cached: 0, output: 0 }, { from: "2026-06-01", input: 2, cached: 0, output: 0 }] };
  assert.equal(priceOf(list, "m", day("2026-01-01"))?.input, 1);
  assert.equal(priceOf(list, "m", day("2026-07-01"))?.input, 2);
  assert.equal(priceOf(list, "m", day("2027-07-01"))?.input, 3);
  // a model that only has a price from some day on has none before it
  assert.equal(priceOf({ m: [{ from: "2027-01-01", input: 3, cached: 0, output: 0 }] }, "m", day("2026-01-01")), undefined);
});

test("cost is tokens times the price per million, cached input at its own rate", () => {
  const usd = costOf({ input: 2, cached: 0.1, output: 10 }, { inputTokens: 1_000_000, cachedInputTokens: 2_000_000, outputTokens: 500_000 });
  assert.equal(Math.round(usd * 1000) / 1000, 7.2);
  assert.equal(costOf({ input: 2, cached: 0.1, output: 10 }, { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }), 0);
});

test("the user's price file is laid over the built-in list", () => {
  const file = join(tmp(), "prices.json");
  writeFileSync(file, JSON.stringify({ "gpt-6.1-sol": { input: 1, cached: 0, output: 5 }, "My-Model": [{ input: 3, cached: 1, output: 9 }, { from: "2027-02-01", input: 6, cached: 2, output: 18 }] }));
  const list = loadPrices(file);
  assert.equal(priceOf(list, "gpt-6.1-sol", day("2026-11-12"))?.output, 5, "replaces the built-in entry");
  assert.equal(priceOf(list, "my-model", day("2027-03-01"))?.input, 6);
  assert.equal(priceOf(list, "gemini-4-argon", day("2026-11-12"))?.input, 2, "the rest of the built-in list stays");
  assert.equal(loadPrices(), DEFAULT_PRICES);
  assert.equal(priceOf(DEFAULT_PRICES, "gpt-6.1-sol", day("2026-11-12"))?.output, 10, "the built-in list itself is not changed");
});

test("a price file that is not what it should be is refused with the reason", () => {
  const dir = tmp();
  const bad = (name: string, value: unknown) => { const f = join(dir, name); writeFileSync(f, JSON.stringify(value)); return f; };
  assert.throws(() => loadPrices(bad("a.json", [1, 2])), /expected an object/);
  assert.throws(() => loadPrices(bad("b.json", { m: { input: 1, output: 2 } })), /"m" needs input, cached and output/);
  assert.throws(() => loadPrices(bad("c.json", { m: { input: -1, cached: 0, output: 2 } })), /"m" needs/);
  assert.throws(() => loadPrices(bad("d.json", { m: { input: 1, cached: 0, output: 2, from: "next week" } })), /YYYY-MM-DD/);
  assert.throws(() => loadPrices(bad("e.json", { m: [] })), /"m" needs/);
  assert.throws(() => loadPrices(join(dir, "missing.json")), /ENOENT/);
});
