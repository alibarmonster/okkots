import type { Address } from "./chain";

/** Wallet and email a Privy user has linked. */
export interface PrivyAccount {
  wallet?: Address;
  email?: string;
}

/**
 * Reads the embedded Privy wallet and the email address out of a Privy
 * linked-accounts list. External wallets are ignored.
 * @param linkedAccounts The user's Privy `linkedAccounts` array.
 */
export function privyAccount(linkedAccounts: unknown[]): PrivyAccount {
  const linked = linkedAccounts as Array<Record<string, unknown>>;
  const wallet = linked.find(
    (a) =>
      a.type === "wallet" &&
      (a.walletClientType === "privy" || a.walletClientType === "privy-v2") &&
      typeof a.address === "string",
  );
  const email = linked.find((a) => a.type === "email" && typeof a.address === "string");
  const out: PrivyAccount = {};
  if (wallet) out.wallet = wallet.address as Address;
  if (email) out.email = email.address as string;
  return out;
}
