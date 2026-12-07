import { describe, expect, it } from "vitest";

import { privyAccount } from "../lib/account";

const PRIVY = "0x00000000000000000000000000000000000000a1";

describe("privyAccount", () => {
  it("returns the email and the privy wallet", () => {
    expect(
      privyAccount([
        { type: "email", address: "a@b.co" },
        { type: "wallet", walletClientType: "privy", address: PRIVY },
      ]),
    ).toEqual({ email: "a@b.co", wallet: PRIVY });
  });

  it("accepts a privy-v2 wallet", () => {
    expect(privyAccount([{ type: "wallet", walletClientType: "privy-v2", address: PRIVY }])).toEqual({
      wallet: PRIVY,
    });
  });

  it("ignores external wallets", () => {
    expect(privyAccount([{ type: "wallet", walletClientType: "metamask", address: PRIVY }])).toEqual({});
  });

  it("returns an empty account when nothing is linked", () => {
    expect(privyAccount([])).toEqual({});
  });
});
