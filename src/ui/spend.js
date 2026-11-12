// What people and teams have spent, worded the same way in the panel and on the map.
// The rows come from the hub (`Spend` in src/core/types.ts), one per employee ever hired.

export const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** Several rows added up into one of the same shape. */
export function total(rows) {
  const t = { usd: 0, estimated: false, unpricedTokens: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  for (const s of rows) {
    t.usd += s.usd; t.estimated ||= s.estimated; t.unpricedTokens += s.unpricedTokens;
    t.inputTokens += s.inputTokens; t.cachedInputTokens += s.cachedInputTokens; t.outputTokens += s.outputTokens;
  }
  return t;
}

/**
 * "$1.23" as the vendor reported it, "≈$1.23" when any of it was worked out from list
 * prices, a trailing "+" when some tokens had no price, "45k tok" when none had, and
 * nothing at all for someone who has not used anything yet.
 */
export function amount(s) {
  if (!s || !(s.usd || s.inputTokens || s.cachedInputTokens || s.outputTokens)) return "";
  if (!s.usd && s.unpricedTokens) return `${tokens(s.unpricedTokens)} tok`;
  if (s.usd < 0.005) return "<$0.01";
  return `${s.estimated ? "≈" : ""}$${s.usd.toFixed(2)}${s.unpricedTokens ? "+" : ""}`;
}

/** The long form, for a tooltip. */
export function explain(s) {
  if (!amount(s)) return "Nothing used yet.";
  const lines = [`${tokens(s.inputTokens)} input · ${tokens(s.cachedInputTokens)} cached input · ${tokens(s.outputTokens)} output tokens${s.model ? ` · ${s.model}` : ""}`];
  if (s.estimated) lines.push("≈ worked out from the vendor's API list prices. On a subscription you are not billed this: it is what the same work would cost on the API.");
  else if (s.usd) lines.push("As the agent's own CLI reports it, at API list prices. On a subscription this is not a bill.");
  if (s.unpricedTokens) lines.push(`${tokens(s.unpricedTokens)} tokens ran on a model the price list does not know and are not in the amount (see OPENPLAN_PRICES).`);
  return lines.join("\n");
}

/** A team is the workers of one project folder, the ones who have left included. */
export const teamRows = (spend, project) => [...spend.values()].filter((s) => s.role !== "manager" && s.project === project);
