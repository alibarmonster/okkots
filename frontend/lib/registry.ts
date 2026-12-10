import { resolveDeployment, type Address, type DeploymentSheet } from "./chain";

export const OKKOTS_PLATFORM = "okkots" as const;

export interface FeaturedStock {
  symbol: string;
  name: string;
  address: Address;
}

export const FEATURED_STOCKS: FeaturedStock[] = [
  { symbol: "AAPLc", name: "Apple · Tokenized", address: "0xb200000000000000000000C2e324d24d7eEcd1fb" },
  { symbol: "NVDAc", name: "NVIDIA · Tokenized", address: "0x2222222222222222222222222222222222222222" },
  { symbol: "MSFTc", name: "Microsoft · Tokenized", address: "0x3333333333333333333333333333333333333333" },
  { symbol: "GOOGLc", name: "Alphabet · Tokenized", address: "0x4444444444444444444444444444444444444444" },
  { symbol: "COINc", name: "Coinbase · Tokenized", address: "0x5555555555555555555555555555555555555555" },
];

/** Logo files under public/logos, by ticker. */
const STOCK_LOGOS: Record<string, string> = {
  AAPLc: "/logos/apple.svg",
  AAPLt: "/logos/apple.svg",
  NVDAc: "/logos/nvidia.svg",
  NVDAt: "/logos/nvidia.svg",
  MSFTc: "/logos/microsoft.svg",
  MSFTt: "/logos/microsoft.svg",
  GOOGLc: "/logos/google.svg",
  GOOGLt: "/logos/google.svg",
  COINc: "/logos/coinbase.svg",
  COINt: "/logos/coinbase.svg",
  METAc: "/logos/meta.svg",
  METAt: "/logos/meta.svg",
  NFLXc: "/logos/netflix.svg",
  NFLXt: "/logos/netflix.svg",
  PYPLt: "/logos/paypal.svg",
  SPOTt: "/logos/spotify.svg",
  SHOPt: "/logos/shopify.svg",
  ABNBt: "/logos/airbnb.svg",
  ADBEt: "/logos/adobe.svg",
  CRMt: "/logos/salesforce.svg",
};

/** Logo URL for a stock ticker, or undefined when there is none. */
export function stockLogo(symbol: string): string | undefined {
  return STOCK_LOGOS[symbol];
}

/** Strips deployment suffixes (" · Tokenized", " · Test") and "Mock " prefixes for display. */
export function cleanStockName(name: string): string {
  return name.replace(/ · (Tokenized|Test)$/, "").replace(/^Mock /, "");
}

export interface ResolvedStock extends FeaturedStock {
  cleanName: string;
  logo?: string;
}

/**
 * Resolves a token contract address against the active deployment's stocks
 * (falling back to the featured list), case-insensitively. Returns undefined
 * for unknown / unlisted token addresses.
 */
export function findStockByAddress(address: string, sheet?: DeploymentSheet): ResolvedStock | undefined {
  const target = address.toLowerCase();
  const active = getFeaturedStocks(sheet);
  const match =
    active.find((s) => s.address.toLowerCase() === target) ??
    FEATURED_STOCKS.find((s) => s.address.toLowerCase() === target);
  if (!match) return undefined;
  return {
    ...match,
    cleanName: cleanStockName(match.name),
    logo: stockLogo(match.symbol),
  };
}

/**
 * Stocks offered in gift UIs. With an active deployment sheet that lists
 * `stocks`, all of them are offered in sheet order; failing that, only
 * `contracts.stock` (the demo list's addresses are not approved on the
 * deployed escrow); otherwise the default list.
 */
export function getFeaturedStocks(sheet?: DeploymentSheet): FeaturedStock[] {
  const dep = resolveDeployment(sheet);
  if (!dep.deployed) return FEATURED_STOCKS;
  // Referentially stable per content: consumers memoize on this list and the
  // gift widget refetches the price whenever the stock object identity changes.
  if (dep.stocks?.length) {
    const key = dep.stocks.map((s) => `${s.symbol}|${s.name}|${s.address}`).join(",");
    let list = deployedStockCache.get(key);
    if (!list) {
      list = dep.stocks.map(({ symbol, name, address }) => ({ symbol, name, address }));
      deployedStockCache.set(key, list);
    }
    return list;
  }
  const stock = dep.contracts.stock;
  if (!stock) return FEATURED_STOCKS;
  let list = deployedStockCache.get(stock);
  if (!list) {
    list = [{ symbol: "AAPLt", name: "Apple · Test", address: stock }];
    deployedStockCache.set(stock, list);
  }
  return list;
}

const deployedStockCache = new Map<string, FeaturedStock[]>();

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const RESERVED_USERNAMES: readonly string[] = [
  "dashboard",
  "claim",
  "overlay",
  "receipt",
  "api",
  "gift",
  "admin",
  "okkots",
  "_next",
];
export const DISPLAY_NAME_MAX_BYTES = 48;
export const BIO_MAX_BYTES = 160;

/** Validates an okkots platform username, stripping leading @ or / and lowercasing. */
export function validateUsername(raw: string): { handle?: string; error?: string } {
  const cleaned = raw.trim().replace(/^[@/]+/, "").toLowerCase();
  if (!cleaned) {
    return { error: "Enter a username." };
  }
  if (!/^[a-z0-9_]{3,20}$/.test(cleaned)) {
    return { error: "Usernames are 3–20 characters: lowercase letters, numbers and underscores." };
  }
  if (RESERVED_USERNAMES.includes(cleaned)) {
    return { error: `"${cleaned}" is reserved.` };
  }
  return { handle: cleaned };
}

/** Checks profile text against the contract's UTF-8 byte limits. */
export function validateProfile(p: { displayName: string; bio: string }): string | undefined {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  if (bytes(p.displayName) > DISPLAY_NAME_MAX_BYTES) return "Display name is too long (48 bytes max).";
  if (bytes(p.bio) > BIO_MAX_BYTES) return "Bio is too long (160 bytes max).";
  return undefined;
}
