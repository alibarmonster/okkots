import { describe, expect, it } from "vitest";

import { walletDeepLinks } from "../lib/deeplinks";

describe("walletDeepLinks", () => {
  it("builds MetaMask and Coinbase Wallet dapp links for a page url", () => {
    const links = walletDeepLinks("https://okkots.alibar.xyz/alice");
    expect(links.metamask).toBe("https://metamask.app.link/dapp/okkots.alibar.xyz/alice");
    expect(links.coinbase).toBe("https://go.cb-w.com/dapp?cb_url=https%3A%2F%2Fokkots.alibar.xyz%2Falice");
  });
});
