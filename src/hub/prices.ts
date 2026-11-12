// What tokens cost, for the vendors that report tokens but no money (Codex, agy).
// Claude Code reports dollars itself and needs no entry here.
//
// These are the vendors' API list prices in US dollars per million tokens. Someone on a
// subscription (ChatGPT, Google AI) is not billed per token, so for them the figure is what
// the same work would have cost on the API: a yardstick for comparing people and teams, not
// an invoice. Checked on 2026-11-12 against
//   https://developers.openai.com/api/docs/pricing
//   https://aistudio.google.com/docs/pricing
// Not modelled: OpenAI's higher price for requests over 272K input tokens, batch/flex tiers.
import { readFileSync } from "node:fs";

export interface Price {
  /** Input tokens that were not read from the cache. */
  input: number;
  /** Input tokens read from the cache. */
  cached: number;
  /** Output tokens, thinking included. */
  output: number;
  /** The day (YYYY-MM-DD) this price starts to apply; absent: from the beginning. */
  from?: string;
}

/** Model id → its prices over time. */
export type PriceList = Record<string, Price[]>;

export const DEFAULT_PRICES: PriceList = {
  "gpt-6.1-sol": [{ input: 2, cached: 0.1, output: 10 }],
  "gemini-4-argon": [{ input: 2, cached: 0.1, output: 10 }, { from: "2026-12-01", input: 4, cached: 0.2, output: 20 }],
  "gemini-3.8-flash": [{ input: 0.75, cached: 0.075, output: 3.75 }, { from: "2027-01-01", input: 1.5, cached: 0.15, output: 7.5 }],
};

const isPrice = (p: any): p is Price =>
  p && [p.input, p.cached, p.output].every((n) => typeof n === "number" && n >= 0) && (p.from === undefined || /^\d{4}-\d{2}-\d{2}$/.test(p.from));

/**
 * The built-in prices with the user's own file laid over them: a JSON object of
 * model id → one price `{input, cached, output}` or a list of them with `from` dates.
 * A model given there replaces the built-in entry of the same name.
 */
export function loadPrices(file?: string): PriceList {
  if (!file) return DEFAULT_PRICES;
  const own = JSON.parse(readFileSync(file, "utf8"));
  if (!own || typeof own !== "object" || Array.isArray(own)) throw new Error(`${file}: expected an object of model id → price`);
  const list: PriceList = { ...DEFAULT_PRICES };
  for (const [model, value] of Object.entries(own)) {
    const entries = Array.isArray(value) ? value : [value];
    if (!entries.length || !entries.every(isPrice)) throw new Error(`${file}: "${model}" needs input, cached and output as numbers (US dollars per million tokens), and from as YYYY-MM-DD when given`);
    list[model.toLowerCase()] = entries;
  }
  return list;
}

/**
 * The price of a model on a day, or nothing when the list does not know the model: an
 * unknown model is never priced by guessing from a similar name. Only the thinking level
 * some vendors append to the id (gemini-4-argon-medium) is ignored.
 */
export function priceOf(list: PriceList, model: string | undefined, at = Date.now()): Price | undefined {
  if (!model) return undefined;
  const id = model.toLowerCase();
  const entries = list[id] ?? list[id.replace(/-(minimal|low|medium|high|xhigh)$/, "")];
  if (!entries) return undefined;
  const day = new Date(at).toISOString().slice(0, 10);
  let best: Price | undefined;
  for (const p of entries) if ((p.from ?? "") <= day && (!best || (p.from ?? "") >= (best.from ?? ""))) best = p;
  return best;
}

/** US dollars for these tokens at this price. */
export function costOf(price: Price, tokens: { inputTokens: number; cachedInputTokens: number; outputTokens: number }): number {
  return (tokens.inputTokens * price.input + tokens.cachedInputTokens * price.cached + tokens.outputTokens * price.output) / 1_000_000;
}
