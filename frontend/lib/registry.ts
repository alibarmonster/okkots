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

export interface CreatorProfile {
  handle: string;
  displayName: string;
  bio: string;
  ownerId?: string;
  wallet?: Address;
  quickAmounts: number[];
  createdAt: number;
}

const STORAGE_KEY = "okkots.creators.v1";

const DEFAULT_SEED: CreatorProfile = {
  handle: "alice",
  displayName: "Alice",
  bio: "Streaming tech & markets. Gift a slice of a tokenized stock instead of a tip.",
  quickAmounts: [5, 10, 25, 50, 100],
  createdAt: 1732000000000,
};

let memoryStore = new Map<string, CreatorProfile>([[DEFAULT_SEED.handle, DEFAULT_SEED]]);

function safeLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage;
    if (
      storage &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function"
    ) {
      return storage;
    }
  } catch {
    return null;
  }
  return null;
}

function readMergedStore(): Map<string, CreatorProfile> {
  const merged = new Map<string, CreatorProfile>(memoryStore);
  const storage = safeLocalStorage();
  if (!storage) return merged;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return merged;
    const parsed = JSON.parse(raw) as Record<string, CreatorProfile>;
    if (parsed && typeof parsed === "object") {
      for (const [key, profile] of Object.entries(parsed)) {
        if (profile && typeof profile.handle === "string") {
          merged.set(key.toLowerCase(), profile);
        }
      }
    }
  } catch {
    // Ignore corrupted storage payloads and fall back to memoryStore.
  }
  return merged;
}

function persistStore(store: Map<string, CreatorProfile>): void {
  memoryStore = store;
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    const serialized = JSON.stringify(Object.fromEntries(store.entries()));
    storage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or serialization errors.
  }
}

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

/** Returns the registered okkots profile for `raw`, or null when unregistered. */
export function getCreatorProfile(raw: string): CreatorProfile | null {
  const { handle } = validateUsername(raw);
  if (!handle) return null;
  return readMergedStore().get(handle) ?? null;
}

/** True when `raw` is a registered username on okkots. */
export function isRegisteredUsername(raw: string): boolean {
  return Boolean(getCreatorProfile(raw));
}

/** Registers or updates a creator's okkots-only username (`/[handle]`). */
export function registerUsername(input: {
  handle: string;
  displayName?: string;
  bio?: string;
  ownerId?: string;
  wallet?: Address;
}): { profile?: CreatorProfile; error?: string } {
  const { handle, error } = validateUsername(input.handle);
  if (error || !handle) {
    return { error: error ?? "Enter a username." };
  }

  const store = readMergedStore();
  const existing = store.get(handle);
  if (existing && existing.ownerId && input.ownerId && existing.ownerId !== input.ownerId) {
    return { error: `@${handle} is already registered by another creator.` };
  }
  if (existing && existing.ownerId && !input.ownerId) {
    return { error: `@${handle} is already registered.` };
  }

  const profile: CreatorProfile = {
    handle,
    displayName: input.displayName?.trim() || existing?.displayName || handle,
    bio:
      input.bio?.trim() ||
      existing?.bio ||
      "Gift a slice of a tokenized stock on okkots instead of a tip.",
    ownerId: input.ownerId ?? existing?.ownerId,
    wallet: input.wallet ?? existing?.wallet,
    quickAmounts: existing?.quickAmounts ?? [5, 10, 25, 50, 100],
    createdAt: existing?.createdAt ?? Date.now(),
  };

  store.set(handle, profile);
  persistStore(store);
  return { profile };
}

/** Lists all registered okkots creator profiles. */
export function listRegisteredCreators(): CreatorProfile[] {
  return Array.from(readMergedStore().values());
}

/** Resets the in-memory and localStorage registry back to the default `alice` seed. */
export function resetRegistryForTests(): void {
  memoryStore = new Map<string, CreatorProfile>([[DEFAULT_SEED.handle, DEFAULT_SEED]]);
  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.removeItem?.(STORAGE_KEY);
    } catch {
      // Ignore cleanup errors.
    }
  }
}
