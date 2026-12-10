// Pay-token and stock balances for the gift and studio wallet UIs, plus the pre-sign USDC check.
import { formatUnits, parseAbi } from "viem";

import { findEscrowAddress, getPayTokenAddress, getPublicClient, type Address, type Client } from "./chain";
import { readFeedPrice } from "./escrow";
import { getFeaturedStocks } from "./registry";
import { readStockBalance } from "./swap";

const USDC_DECIMALS = 6;
const DEFAULT_STOCK_DECIMALS = 18;
const decimalsAbi = parseAbi(["function decimals() view returns (uint8)"]);

async function readFallbackDecimals(token: Address, client: Client = getPublicClient()): Promise<number> {
  try {
    const d = (await client.readContract({ address: token, abi: decimalsAbi, functionName: "decimals" })) as number;
    return Number(d);
  } catch {
    return DEFAULT_STOCK_DECIMALS;
  }
}

export interface StockHolding {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
  balance: bigint;
  /** 8-decimal USD price per share from the token's price feed, when available. */
  price?: bigint;
}

export interface AccountBalances {
  usdc: bigint;
  /** Primary featured stock balance. */
  stock: bigint;
  /** Every featured/deployed stock holding with its decimals and live 8-decimal USD price. */
  stocks?: StockHolding[];
}

/**
 * Reads the owner's pay-token (0n when unset) and all featured/deployed stock
 * balances. Feed prices are fetched only for non-zero holdings so idle stocks
 * cost no extra RPC round-trips, and a missing/failing feed leaves `price`
 * undefined instead of inventing a value.
 */
export async function readAccountBalances(owner: Address, client?: Client): Promise<AccountBalances> {
  const payToken = getPayTokenAddress();
  const featured = getFeaturedStocks();
  const escrowConfigured = Boolean(findEscrowAddress());

  const [usdc, stocks] = await Promise.all([
    payToken ? readStockBalance(payToken, owner, client) : Promise.resolve(0n),
    Promise.all(
      featured.map(async (s): Promise<StockHolding> => {
        const balance = await readStockBalance(s.address, owner, client);
        if (balance <= 0n) {
          return { ...s, decimals: DEFAULT_STOCK_DECIMALS, balance };
        }
        if (escrowConfigured) {
          try {
            const feed = await readFeedPrice(s.address, client);
            return {
              ...s,
              decimals: feed.decimals,
              balance,
              price: BigInt(Math.round(feed.price * 1e8)),
            };
          } catch {
            // Fall through to token.decimals() without inventing a USD price.
          }
        }
        const decimals = await readFallbackDecimals(s.address, client);
        return { ...s, decimals, balance };
      }),
    ),
  ]);

  return { usdc, stock: stocks[0]?.balance ?? 0n, stocks };
}

export class InsufficientBalanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientBalanceError";
  }
}

/**
 * Throws InsufficientBalanceError when `owner` holds less than `amount` pay token.
 * @param who Which kind of payer, for the message.
 */
export async function assertPayBalance(
  owner: Address,
  amount: bigint,
  who: "account" | "wallet",
  client?: Client,
): Promise<void> {
  const payToken = getPayTokenAddress();
  const balance = payToken ? await readStockBalance(payToken, owner, client) : 0n;
  if (balance >= amount) return;
  const shown = Number(formatUnits(balance, USDC_DECIMALS)).toFixed(2);
  throw new InsufficientBalanceError(
    who === "account"
      ? `Your account has $${shown} in test USDC, not enough for this gift.`
      : `This wallet has $${shown} mockUSDC, not enough for this gift. Sign in with email to get $50 of test USDC on your account.`,
  );
}
