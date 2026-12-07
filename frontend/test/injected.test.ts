import { describe, expect, it, vi } from "vitest";

import { ensureInjectedChain, injectedSigner } from "../lib/injected";
import type { TypedDataPayload } from "../lib/typed-data";

describe("ensureInjectedChain", () => {
  it("switches to 0x14a34", async () => {
    const request = vi.fn(async () => null);
    await ensureInjectedChain({ request }, 84532);
    expect(request).toHaveBeenCalledWith({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x14a34" }] });
  });

  it("adds Base Sepolia on 4902 and switches again", async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce({ code: 4902 })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    await ensureInjectedChain({ request }, 84532);
    expect(request.mock.calls.map((c) => c[0].method)).toEqual([
      "wallet_switchEthereumChain",
      "wallet_addEthereumChain",
      "wallet_switchEthereumChain",
    ]);
    expect(request.mock.calls[1][0].params[0]).toMatchObject({ chainId: "0x14a34", chainName: "Base Sepolia" });
  });

  it("rethrows a user rejection (4001)", async () => {
    const err = { code: 4001, message: "rejected" };
    const request = vi.fn().mockRejectedValue(err);
    await expect(ensureInjectedChain({ request }, 84532)).rejects.toBe(err);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("injectedSigner", () => {
  it("sends eth_signTypedData_v4 with the JSON payload", async () => {
    const request = vi.fn(async () => "0xsig");
    const payload = { primaryType: "Permit" } as unknown as TypedDataPayload;
    const from = "0x00000000000000000000000000000000000000d0" as const;
    expect(await injectedSigner({ request }, from)(payload)).toBe("0xsig");
    expect(request).toHaveBeenCalledWith({ method: "eth_signTypedData_v4", params: [from, JSON.stringify(payload)] });
  });
});
