import { describe, expect, it } from "vitest";

import type { DeploymentSheet } from "../lib/chain";
import { FEATURED_STOCKS, getFeaturedStocks } from "../lib/registry";

const STOCK = "0x132E7Db4957174270A4f6f3201cB5857B085970A" as const;

const sheet: DeploymentSheet = {
  deployed: true,
  chainId: 84532,
  startBlock: 1,
  contracts: { stock: STOCK },
};

describe("getFeaturedStocks", () => {
  it("returns only the deployed stock when the sheet has contracts.stock", () => {
    const list = getFeaturedStocks(sheet);
    expect(list).toEqual([{ symbol: "AAPLt", name: "Apple · Test", address: STOCK }]);
  });

  it("falls back to the default list without a deployment", () => {
    expect(getFeaturedStocks()).toEqual(FEATURED_STOCKS);
  });

  it("falls back when the sheet is undeployed or has no stock", () => {
    expect(getFeaturedStocks({ ...sheet, deployed: false })).toEqual(FEATURED_STOCKS);
    expect(getFeaturedStocks({ ...sheet, contracts: {} })).toEqual(FEATURED_STOCKS);
  });

  it("returns the identical array for equivalent sheets (stable reference)", () => {
    const a = getFeaturedStocks(sheet);
    const b = getFeaturedStocks({ ...sheet, contracts: { stock: STOCK } });
    expect(b).toBe(a);
    expect(getFeaturedStocks()).toBe(getFeaturedStocks());
  });
});
