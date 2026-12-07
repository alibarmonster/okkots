// Claim route: two paths, decided by the request. A Bearer token is the
// real path: the caller's verified Privy account must own the okkots
// username behind the gift's handleHash (checked against the registry),
// then a voucher is signed for that owner wallet, never a body-supplied
// recipient, and the claim is relayed gaslessly. Without a token, a
// configured Privy gets 401; only an unconfigured deployment keeps the
// unverified dev path: the body's (platform, handle) must hash to the
// gift's handleHash and a voucher is returned, never relayed. `sponsored`
// reports whether CDP_PAYMASTER_URL is set. A `submit: true` from the old
// placeholder relay gets a 503 pointing at /api/paymaster.
import { type Address, getChainId, getEscrowAddress } from "../../../lib/chain";
import {
  GiftStatus,
  UnlockType,
  encodeClaimGift,
  encodeClaimMilestoneGift,
  readGift,
  withBuilderCode,
  type Gift,
} from "../../../lib/escrow";
import { checkHandleOwner } from "../../../lib/server/ownership";
import { bearerToken, privyConfigured, verifyAccount } from "../../../lib/server/privy-account";
import { requireRelayer } from "../../../lib/server/relayer";
import { relayFailureMessage } from "../../../lib/server/revert";
import { eip712Domain, handleHash, signVoucher } from "../../../lib/voucher";

const ZERO_ADDRESS: Address = `0x${"0".repeat(40)}`;
/** Voucher validity, matching the contract test suite's one-hour window. */
const VOUCHER_TTL_SECONDS = 3600;

interface ClaimBody {
  giftId?: string;
  platform?: string;
  handle?: string;
  recipient?: string;
  submit?: boolean;
}

interface VoucherResponseBody {
  auth: { giftId: string; handleHash: string; recipient: string; milestoneHash?: string; deadline: string };
  signature: `0x${string}`;
  sponsored: boolean;
  mode: "dev" | "privy";
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * POST /api/claim — signs one claim voucher after verifying the gift
 * exists and the caller owns its handle.
 * @param request Body `{giftId, recipient, platform?, handle?, submit?}`;
 *        in privy mode a `Authorization: Bearer <privy token>` header and
 *        just `{giftId, recipient, submit?}`.
 * @returns 200 `{auth, signature, sponsored, mode}`; 503 for a `submit`
 *          request (the sponsored path is the ERC-7677 proxy at
 *          /api/paymaster). 400 on a missing field, 401 on an invalid
 *          token, 403 on an identity mismatch, 404 on an unknown gift
 *          id, 503 when SIGNER_PK or Privy config is unset, 500 when
 *          signing fails.
 */
export async function POST(request: Request): Promise<Response> {
  let body: ClaimBody;
  try {
    body = (await request.json()) as ClaimBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }
  const token = bearerToken(request.headers.get("authorization"));
  if (token) return claimAsOwner(request, body);
  if (privyConfigured()) return json(401, { error: "sign in to claim" });
  return claimDev(body);
}

/** Verified-owner path: ownership check, signed voucher, relayed claim. */
async function claimAsOwner(request: Request, body: ClaimBody): Promise<Response> {
  const { giftId } = body;
  if (!giftId) return json(400, { error: "giftId is required" });
  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  const gift = await readGift(giftId as `0x${string}`);
  if (gift.sender.toLowerCase() === ZERO_ADDRESS) {
    return json(404, { error: `unknown gift id ${giftId}` });
  }
  const unclaimable = claimBlock(gift);
  if (unclaimable) return json(409, { error: unclaimable });

  const owner = await checkHandleOwner(account.wallet, gift.handleHash);
  if (!owner.ok) return json(403, { error: owner.error });

  const signerPk = process.env.SIGNER_PK as `0x${string}` | undefined;
  if (!signerPk) return json(503, { error: "claim signer not configured: set SIGNER_PK" });

  const escrow = getEscrowAddress();
  let voucher: Awaited<ReturnType<typeof sign>>;
  try {
    voucher = await sign(giftId as `0x${string}`, gift, account.wallet, escrow, signerPk);
  } catch {
    return json(500, { error: "voucher signing failed" });
  }
  const { auth, signature } = voucher;

  const relayer = await requireRelayer();
  if (relayer instanceof Response) return relayer;
  try {
    const data = gift.unlockType === UnlockType.MILESTONE
      ? encodeClaimMilestoneGift(auth as Parameters<typeof encodeClaimMilestoneGift>[0], signature)
      : encodeClaimGift(auth, signature);
    const txHash = await relayer.send(withBuilderCode({ to: escrow, data }));
    await relayer.waitForSuccess(txHash);
    return json(200, {
      auth: { ...auth, deadline: auth.deadline.toString() },
      signature,
      txHash,
      recipient: account.wallet,
      mode: "privy",
    });
  } catch (e) {
    return json(500, { error: `claim failed: ${relayFailureMessage(e)}` });
  }
}

/** Why a gift cannot be claimed right now, or undefined when it can. */
function claimBlock(gift: Gift): string | undefined {
  if (gift.status !== GiftStatus.PENDING) return "this gift was already claimed or refunded";
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (now >= gift.expiryTimestamp) return "the claim window for this gift has closed";
  if (gift.unlockType === UnlockType.TIME && now < gift.unlockTimestamp) {
    return `this gift unlocks at ${new Date(Number(gift.unlockTimestamp) * 1000).toISOString()}`;
  }
  return undefined;
}

/** Signs the ClaimAuth (or MilestoneClaimAuth) voucher for `recipient`. */
async function sign(giftId: `0x${string}`, gift: Gift, recipient: Address, escrow: Address, signerPk: `0x${string}`) {
  const deadline = BigInt(Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS);
  const auth = gift.unlockType === UnlockType.MILESTONE
    ? { giftId, handleHash: gift.handleHash, recipient, milestoneHash: gift.milestoneHash, deadline }
    : { giftId, handleHash: gift.handleHash, recipient, deadline };
  const signature = await signVoucher(auth, eip712Domain(escrow, getChainId()), signerPk);
  return { auth, signature };
}

/** Unverified dev path, only reachable while Privy is unconfigured. */
async function claimDev(body: ClaimBody): Promise<Response> {
  const { giftId, platform, handle, recipient } = body;
  if (!giftId || !recipient) {
    return json(400, { error: "giftId and recipient are required" });
  }
  if (!platform || !handle) {
    return json(400, { error: "giftId, platform, handle and recipient are required" });
  }

  const gift = await readGift(giftId as `0x${string}`);
  if (gift.sender.toLowerCase() === ZERO_ADDRESS) {
    return json(404, { error: `unknown gift id ${giftId}` });
  }

  const claimedHash = handleHash(platform, handle);
  if (claimedHash !== gift.handleHash) {
    return json(403, { error: `dev session mismatch: (${platform}, ${handle}) does not own gift ${giftId}` });
  }

  const signerPk = process.env.SIGNER_PK as `0x${string}` | undefined;
  if (!signerPk) {
    return json(503, { error: "claim signer not configured: set SIGNER_PK" });
  }

  let voucher: Awaited<ReturnType<typeof sign>>;
  try {
    voucher = await sign(giftId as `0x${string}`, gift, recipient as Address, getEscrowAddress(), signerPk);
  } catch (e) {
    return json(500, { error: `voucher signing failed: ${errorMessage(e)}` });
  }
  const { auth, signature } = voucher;

  const paymasterUrl = process.env.CDP_PAYMASTER_URL;
  if (body.submit) {
    // the old CDP-agnostic relay is gone: a real sponsored claim is a
    // user operation the AA-capable wallet submits through the ERC-7677
    // proxy, not a server-side handoff
    return json(503, {
      error: "sponsored submission goes through the ERC-7677 paymaster proxy at /api/paymaster",
    });
  }

  return json(200, {
    auth: { ...auth, deadline: auth.deadline.toString() },
    signature,
    sponsored: Boolean(paymasterUrl),
    mode: "dev",
  } satisfies VoucherResponseBody);
}
