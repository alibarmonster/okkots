// Money and share display math per Task 30: value is raw units times the
// feed price only, shares scale through the token's toUIAmount, and percent
// change compares feed answers directly — mirroring ValueMath.sol. Task 38:
// formatShares renders the toUIAmount answer at the token's own decimals,
// never a fixed 1e18, so an 8-decimal token and an 18-decimal one holding
// equal economic value print the same string.
import { describe, expect, it } from "vitest";

import { formatShares, percentChange, valueUSD } from "../lib/format";

describe("format", () => {
  it("computes valueUSD as raw × feed price", () => {
    expect(valueUSD(10, 100)).toBe(1000);
  });

  it("formats shares at an 8-decimal token's own scale", () => {
    expect(formatShares(10_00000000n, 10_20000000n, 8)).toBe("10.2");
  });

  it("formats the same value at 18 decimals identically", () => {
    expect(formatShares(10_000000000_000000000n, 10_200000000_000000000n, 18)).toBe("10.2");
  });

  it("keeps 8-decimal dust visible instead of rounding to zero", () => {
    expect(formatShares(1n, 1n, 8)).toBe("0.00000001");
  });

  it("formats signed percent change between feed prices", () => {
    expect(percentChange(112, 100)).toBe("+12.00%");
  });
});
