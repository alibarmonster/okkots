// Money and share display math per Task 30: value is raw units times the
// feed price only, shares scale through the token's toUIAmount, and percent
// change compares feed answers directly — mirroring ValueMath.sol.
import { describe, expect, it } from "vitest";

import { formatShares, percentChange, valueUSD } from "../lib/format";

describe("format", () => {
  it("computes valueUSD as raw × feed price", () => {
    expect(valueUSD(10, 100)).toBe(1000);
  });

  it("scales shares through the token's toUIAmount", () => {
    expect(formatShares(10, 1.02)).toBe(10.2);
  });

  it("formats signed percent change between feed prices", () => {
    expect(percentChange(112, 100)).toBe("+12.00%");
  });
});
