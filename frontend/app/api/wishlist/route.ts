// POST /api/wishlist: lets a signed-in creator pick (or clear) the stock
// gifts to their username are denominated in. The trusted signer vouches
// for the choice, since handle hashes have no on-chain owner, and the
// relayer submits setStockWishlist so the creator pays no gas.
import { type Address, getChainId, getEscrowAddress } from "../../../lib/chain";
import { encodeSetStockWishlist, withBuilderCode } from "../../../lib/escrow";
import { readNameOf } from "../../../lib/names";
import { getFeaturedStocks } from "../../../lib/registry";
import { verifyAccount } from "../../../lib/server/privy-account";
import { requireRelayer } from "../../../lib/server/relayer";
import { relayFailureMessage } from "../../../lib/server/revert";
import { eip712Domain, handleHash, signWishlistVoucher } from "../../../lib/voucher";

const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const VOUCHER_TTL_SECONDS = 3600;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * POST /api/wishlist with `Authorization: Bearer <privy token>` and body
 * `{ token }` (the zero address clears the choice).
 * @returns 200 `{ txHash }`; 400 for a malformed body or unknown stock,
 *          401 on a bad token, 403 when the account has no username, 502
 *          when the registry read fails, 503 when SIGNER_PK, the relayer
 *          or Privy config is unset, 500 when signing or relaying fails.
 */
export async function POST(request: Request): Promise<Response> {
  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return json(400, { error: "invalid JSON body" });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return json(400, { error: "invalid JSON body" });
  }
  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  let name: string;
  try {
    name = await readNameOf(account.wallet);
  } catch {
    return json(502, { error: "could not read chain state — try again" });
  }
  if (name === "") return json(403, { error: "this account has no okkots username yet" });

  const token = body.token;
  if (typeof token !== "string" || !ADDRESS.test(token)) {
    return json(400, { error: "token must be an address" });
  }
  const listed = token.toLowerCase() === ZERO_ADDRESS
    || getFeaturedStocks().some((s) => s.address.toLowerCase() === token.toLowerCase());
  if (!listed) return json(400, { error: "unknown stock" });

  const signerPk = process.env.SIGNER_PK as `0x${string}` | undefined;
  if (!signerPk) return json(503, { error: "claim signer not configured: set SIGNER_PK" });

  const escrow = getEscrowAddress();
  const auth = {
    handleHash: handleHash("okkots", name),
    token: token as Address,
    deadline: BigInt(Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS),
  };
  let signature: `0x${string}`;
  try {
    signature = await signWishlistVoucher(auth, eip712Domain(escrow, getChainId()), signerPk);
  } catch {
    return json(500, { error: "voucher signing failed" });
  }

  const relayer = await requireRelayer();
  if (relayer instanceof Response) return relayer;
  try {
    const txHash = await relayer.send(withBuilderCode({ to: escrow, data: encodeSetStockWishlist(auth, signature) }));
    await relayer.waitForSuccess(txHash);
    return json(200, { txHash });
  } catch (e) {
    return json(500, { error: `wishlist update failed: ${relayFailureMessage(e)}` });
  }
}
