import { BaseError, encodeErrorResult, parseAbi } from "viem";
import { describe, expect, it } from "vitest";

import { relayFailureMessage } from "../lib/server/revert";

const abi = parseAbi([
  "error TooLittleReceived(uint256 received, uint256 minimum)",
  "error SwapOutputTooLow(uint256 received, uint256 minStockOut)",
]);

/** A viem error whose cause carries revert `data`, as a failed relay send does. */
function reverted(data: `0x${string}`) {
  return new BaseError("relay failed", { cause: Object.assign(new Error("execution reverted"), { data }) });
}

describe("relayFailureMessage slippage reverts", () => {
  const expected = "the price moved — try again with a fresh quote";

  it("decodes the priced router's TooLittleReceived", () => {
    const data = encodeErrorResult({ abi, errorName: "TooLittleReceived", args: [1n, 2n] });
    expect(relayFailureMessage(reverted(data))).toBe(expected);
  });

  it("decodes the escrow's SwapOutputTooLow", () => {
    const data = encodeErrorResult({ abi, errorName: "SwapOutputTooLow", args: [1n, 2n] });
    expect(relayFailureMessage(reverted(data))).toBe(expected);
  });
});
