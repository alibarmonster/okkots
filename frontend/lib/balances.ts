// Pay-token and stock balances for the gift UIs, and the pre-sign USDC check.
import { formatUnits } from "viem";

import { getPayTokenAddress, type Address, type Client } from "./chain";
import { getFeaturedStocks } from "./registry";
import { readStockBalance } from "./swap";

const USDC_DECIMALS = 6;

export interface AccountBalances {
  usdc: bigint;
  stock: bigint;
}

/** Reads the owner's pay-token (0n when unset) and featured-stock balances. */
export async function readAccountBalances(owner: Address, client?: Client): Promise<AccountBalances> {
  const payToken = getPayTokenAddress();
  const [usdc, stock] = await Promise.all([
    payToken ? readStockBalance(payToken, owner, client) : Promise.resolve(0n),
    readStockBalance(getFeaturedStocks()[0].address, owner, client),
  ]);
  return { usdc, stock };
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
