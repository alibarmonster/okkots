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

/**
 * Stocks offered in gift UIs. With an active deployment sheet that lists
 * `contracts.stock`, only that approved stock is offered (the demo list's
 * addresses are not approved on the deployed escrow); otherwise the default list.
 */
export function getFeaturedStocks(sheet?: DeploymentSheet): FeaturedStock[] {
  const dep = resolveDeployment(sheet);
  const stock = dep.deployed ? dep.contracts.stock : undefined;
  if (!stock) return FEATURED_STOCKS;
  // Referentially stable per address: consumers memoize on this list and the
  // gift widget refetches the price whenever the stock object identity changes.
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
