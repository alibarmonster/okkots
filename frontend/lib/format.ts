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
 * Share count string for a deposit under the token's UI multiplier,
 * mirroring the receipt NFT's own rendering: whole part, point, fraction
 * with insignificant trailing zeros trimmed. Never assumes 1e18 — the
 * same economic value formats to the same string whether the token
 * reports 8 or 18 decimals.
 * @param raw Deposit in the token's raw units; the provenance of `toUI`,
 *        carried so call sites pass the escrow's own (raw, toUIAmount(raw))
 *        pair verbatim — the rendered number is `toUI` alone.
 * @param toUI Share count at `decimals` scale: the token's
 *        `toUIAmount(raw)` answer, or the receipt's 18-normalised
 *        `sharesUI` with `decimals` 18.
 * @param decimals Scale `toUI` is held at; a real B20 reports 8.
 * @returns Share display string, e.g. (10e8, 10.2e8, 8) → "10.2".
 */
export function formatShares(raw: bigint, toUI: bigint, decimals: number): string {
  void raw;
  const scale = 10n ** BigInt(decimals);
  const whole = toUI / scale;
  const fraction = toUI % scale;
  if (fraction === 0n) return whole.toString();
  const frac = fraction.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}.${frac}`;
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
