// Money and share display math mirroring src/libraries/ValueMath.sol: value
// is raw units times the feed price only (the B20 equity feed already
// carries the multiplier, so applying it again double-counts splits and
// dividends), and percent change compares feed answers directly.

/**
 * USD value of `raw` display units at `feedPrice` USD per unit.
 * Equals ValueMath.valueUSD once both inputs are scaled to display units.
 * @param raw Token amount in display units.
 * @param feedPrice Total-return feed price, USD per token.
 * @returns USD value.
 */
export function valueUSD(raw: number, feedPrice: number): number {
  return raw * feedPrice;
}

/**
 * Formats a USD value with cents, e.g. 1000 → "$1,000.00".
 * @param v USD value in display units.
 * @returns Locale-formatted USD string.
 */
export function formatUSD(v: number): string {
  return v.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/**
 * Share count for `raw` display units under the token's UI multiplier.
 * `toUIAmount` is the token's `uiMultiplier / 1e18`, the per-unit factor its
 * `toUIAmount(raw)` contract call applies; storage amounts never use it.
 * @param raw Token amount in display units.
 * @param toUIAmount Per-unit UI multiplier, e.g. 1.02.
 * @returns Display-only share count.
 */
export function formatShares(raw: number, toUIAmount: number): number {
  return raw * toUIAmount;
}

/**
 * Signed percent change from the deposit-time feed answer to the current one.
 * @param now Current feed price.
 * @param then Feed price captured at deposit.
 * @returns Two-decimal signed string, e.g. (112, 100) → "+12.00%".
 * @throws RangeError when `then` is zero (no baseline to divide by).
 */
export function percentChange(now: number, then: number): string {
  if (then === 0) throw new RangeError("percentChange: baseline price is zero");
  const pct = ((now - then) / then) * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(2)}%`;
}
