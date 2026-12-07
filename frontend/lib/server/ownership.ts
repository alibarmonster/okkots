// Confirms a wallet owns the okkots username behind a handle hash.
import type { Address, Client } from "../chain";
import { readNameOf, readOwnerOf } from "../names";
import { handleHash } from "../voucher";

export type OwnershipCheck = { ok: true; username: string } | { ok: false; error: string };

/**
 * Checks that `wallet`'s okkots username hashes to `targetHandleHash` and
 * that the registry names `wallet` as its owner.
 */
export async function checkHandleOwner(
  wallet: Address,
  targetHandleHash: `0x${string}`,
  client?: Client,
): Promise<OwnershipCheck> {
  const name = await readNameOf(wallet, client);
  if (name === "") return { ok: false, error: "this account has no okkots username yet" };
  const other = { ok: false as const, error: "this belongs to another creator's username" };
  if (handleHash("okkots", name).toLowerCase() !== targetHandleHash.toLowerCase()) return other;
  const owner = await readOwnerOf(name, client);
  if (owner.toLowerCase() !== wallet.toLowerCase()) return other;
  return { ok: true, username: name };
}
