import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import type { DeploymentSheet } from "../lib/chain";
import {
  FEATURED_STOCKS,
  RESERVED_USERNAMES,
  cleanStockName,
  findStockByAddress,
  getFeaturedStocks,
  stockLogo,
  validateProfile,
  validateUsername,
} from "../lib/registry";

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

  it("returns every sheet stock in order when the sheet lists stocks", () => {
    const stocks = [
      { symbol: "AAPLt", name: "Apple · Test", address: STOCK, feed: "0x1111111111111111111111111111111111111111" },
      { symbol: "NVDAt", name: "Mock NVIDIA", address: "0x2222222222222222222222222222222222222222", feed: "0x3333333333333333333333333333333333333333" },
    ] as const;
    const list = getFeaturedStocks({ ...sheet, stocks: stocks.map((s) => ({ ...s })) });
    expect(list).toEqual([
      { symbol: "AAPLt", name: "Apple · Test", address: STOCK },
      { symbol: "NVDAt", name: "Mock NVIDIA", address: "0x2222222222222222222222222222222222222222" },
    ]);
  });

  it("keeps the single-stock behaviour for an empty stocks array", () => {
    expect(getFeaturedStocks({ ...sheet, stocks: [] })).toEqual([
      { symbol: "AAPLt", name: "Apple · Test", address: STOCK },
    ]);
  });

  it("is referentially stable per stocks list", () => {
    const mk = () => ({
      ...sheet,
      stocks: [{ symbol: "NVDAt", name: "Mock NVIDIA", address: "0x2222222222222222222222222222222222222222" as const }],
    });
    expect(getFeaturedStocks(mk())).toBe(getFeaturedStocks(mk()));
  });

  it("returns the identical array for equivalent sheets (stable reference)", () => {
    const a = getFeaturedStocks(sheet);
    const b = getFeaturedStocks({ ...sheet, contracts: { stock: STOCK } });
    expect(b).toBe(a);
    expect(getFeaturedStocks()).toBe(getFeaturedStocks());
  });
});

describe("validateUsername", () => {
  const FORMAT = "Usernames are 3–20 characters: lowercase letters, numbers and underscores.";

  it("normalises @, whitespace and case", () => {
    expect(validateUsername("@Alice ")).toEqual({ handle: "alice" });
  });

  it("rejects an empty name", () => {
    expect(validateUsername("  @ ")).toEqual({ error: "Enter a username." });
  });

  it("rejects bad lengths and characters", () => {
    expect(validateUsername("ab")).toEqual({ error: FORMAT });
    expect(validateUsername("a".repeat(21))).toEqual({ error: FORMAT });
    expect(validateUsername("al-ice")).toEqual({ error: FORMAT });
    expect(validateUsername("a".repeat(20))).toEqual({ handle: "a".repeat(20) });
  });

  it.each(RESERVED_USERNAMES)("rejects reserved name %s", (name) => {
    expect(validateUsername(name)).toEqual({ error: `"${name}" is reserved.` });
  });
});

describe("validateProfile", () => {
  it("limits the display name to 48 bytes", () => {
    expect(validateProfile({ displayName: "a".repeat(48), bio: "" })).toBeUndefined();
    expect(validateProfile({ displayName: "a".repeat(49), bio: "" })).toBe(
      "Display name is too long (48 bytes max).",
    );
  });

  it("limits the bio to 160 bytes", () => {
    expect(validateProfile({ displayName: "", bio: "a".repeat(160) })).toBeUndefined();
    expect(validateProfile({ displayName: "", bio: "a".repeat(161) })).toBe("Bio is too long (160 bytes max).");
  });

  it("counts UTF-8 bytes, not characters", () => {
    expect(validateProfile({ displayName: "é".repeat(25), bio: "" })).toBe(
      "Display name is too long (48 bytes max).",
    );
  });
});

describe("stockLogo", () => {
  it("maps every mock stock symbol and usdc to a logo file", () => {
    const expected: Record<string, string> = {
      AAPLt: "apple", NVDAt: "nvidia", MSFTt: "microsoft", GOOGLt: "google", METAt: "meta",
      NFLXt: "netflix", COINt: "coinbase", PYPLt: "paypal", SPOTt: "spotify", SHOPt: "shopify",
      ABNBt: "airbnb", ADBEt: "adobe", CRMt: "salesforce",
    };
    for (const [symbol, brand] of Object.entries(expected)) {
      expect(stockLogo(symbol)).toBe(`/logos/${brand}.svg`);
      expect(existsSync(path.join(process.cwd(), "public/logos", `${brand}.svg`))).toBe(true);
    }
    expect(existsSync(path.join(process.cwd(), "public/logos/usdc.svg"))).toBe(true);
    expect(stockLogo("NOPE")).toBeUndefined();
  });
});

describe("cleanStockName and findStockByAddress", () => {
  it("strips Mock prefixes and Tokenized/Test suffixes", () => {
    expect(cleanStockName("Mock Coinbase")).toBe("Coinbase");
    expect(cleanStockName("Apple · Test")).toBe("Apple");
    expect(cleanStockName("NVIDIA · Tokenized")).toBe("NVIDIA");
  });

  it("resolves deployed tokenized stocks case-insensitively with clean names and logos", () => {
    const coinAddr = "0x74D2E76DCebb9efc7136364330FEe4b8Df8b8235" as const;
    const customSheet: DeploymentSheet = {
      ...sheet,
      stocks: [
        { symbol: "AAPLt", name: "Apple · Test", address: STOCK },
        { symbol: "COINt", name: "Mock Coinbase", address: coinAddr },
      ],
    };
    const resolved = findStockByAddress(coinAddr.toLowerCase(), customSheet);
    expect(resolved).toEqual({
      symbol: "COINt",
      name: "Mock Coinbase",
      cleanName: "Coinbase",
      address: coinAddr,
      logo: "/logos/coinbase.svg",
    });
    expect(findStockByAddress("0x9999999999999999999999999999999999999999", customSheet)).toBeUndefined();
  });
});
