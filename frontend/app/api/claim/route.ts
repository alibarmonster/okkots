// Claim route: two paths, decided by the request. A Bearer token is the
// real path: the caller's verified Privy account must own the okkots
// username behind the gift's handleHash (checked against the registry),
// then a voucher is signed for that owner wallet, never a body-supplied
// recipient, and the claim is relayed gaslessly. Without a token, a
// configured Privy gets 401; a half-set Privy config gets 503; only a
// deployment with both Privy vars unset (and not Base mainnet) keeps the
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
  PotNotIndexedError,
  encodeClaimPot,
  readGift,
  readPot,
  readPotStage,
  withBuilderCode,
  type Gift,
} from "../../../lib/escrow";
import { checkHandleOwner } from "../../../lib/server/ownership";
import { bearerToken, privyConfigured, privyPartiallyConfigured, verifyAccount } from "../../../lib/server/privy-account";
import { requireRelayer } from "../../../lib/server/relayer";
import { relayFailureMessage } from "../../../lib/server/revert";
import { eip712Domain, handleHash, signVoucher } from "../../../lib/voucher";

const ZERO_ADDRESS: Address = `0x${"0".repeat(40)}`;
/** Voucher validity, matching the contract test suite's one-hour window. */
const VOUCHER_TTL_SECONDS = 3600;

interface ClaimBody {
  giftId?: string;
  potId?: string;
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

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const CHAIN_READ_FAILED = "could not read chain state — try again";

/**
 * POST /api/claim: claims a gift (or, with `potId`, a pot) for its handle's
 * owner.
 * @param request JSON body `{giftId}` or `{potId}` plus a
 *        `Authorization: Bearer <privy token>` header (privy mode). The
 *        unconfigured-Privy dev path takes `{giftId, platform, handle,
 *        recipient, submit?}` and no token.
 * @returns Privy gift claim: 200 `{auth, signature, txHash, recipient,
 *          mode: "privy"}` after the claim is relayed. Pot claim: 200
 *          `{txHash, recipient, mode: "privy"}`. Dev path: 200 `{auth,
 *          signature, sponsored, mode: "dev"}`, or 503 for a `submit`
 *          request. 400 on a missing or malformed id, 401 on a missing or
 *          invalid token, 403 when the account does not own the handle,
 *          404 on an unknown gift or pot, 409 when the gift or pot cannot
 *          be claimed now (settled, expired, locked, or a pot with a
 *          milestone proposal in flight), 502 when a chain read fails, 503
 *          when SIGNER_PK, the relayer or Privy config is unset, 500 when
 *          signing or relaying fails.
 */
export async function POST(request: Request): Promise<Response> {
  let body: ClaimBody;
  try {
    body = (await request.json()) as ClaimBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return json(400, { error: "invalid JSON body" });
  }
  // a half-set Privy config must never fall through to the unverified dev path
  if (privyPartiallyConfigured()) return json(503, { error: "privy misconfigured" });
  const token = bearerToken(request.headers.get("authorization"));
  if (body.potId !== undefined) return claimPotAsOwner(request, body.potId, Boolean(token));
  if (token) return claimAsOwner(request, body);
  if (privyConfigured()) return json(401, { error: "sign in to claim" });
  // the dev path hands out trusted-signer vouchers: never on Base mainnet
  if (getChainId() === 8453) return json(503, { error: "dev claim path is disabled on mainnet" });
  return claimDev(body);
}

/** Pot claim for the verified owner; only pots with no live proposal. */
async function claimPotAsOwner(request: Request, potId: unknown, hasToken: boolean): Promise<Response> {
  if (!hasToken) {
    return privyConfigured()
      ? json(401, { error: "sign in to claim" })
      : json(400, { error: "pot claims need a signed-in creator" });
  }
  if (typeof potId !== "string" || !BYTES32.test(potId)) {
    return json(400, { error: "potId must be a 32-byte hex id" });
  }
  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  const id = potId.toLowerCase() as `0x${string}`;
  let pot: Awaited<ReturnType<typeof readPot>>["pot"];
  try {
    pot = (await readPot(id)).pot;
  } catch (e) {
    if (e instanceof PotNotIndexedError) return json(404, { error: `unknown pot id ${potId}` });
    return json(502, { error: CHAIN_READ_FAILED });
  }
  if (pot.status !== "PENDING" || BigInt(Math.floor(Date.now() / 1000)) >= pot.expiry) {
    return json(409, { error: "this pot is already settled or expired" });
  }
  // claimPot itself never checks the stage, so the gate reads it from chain
  // (the indexer may lag a fresh proposal) right before anything is signed
  let stage: Awaited<ReturnType<typeof readPotStage>>;
  try {
    stage = await readPotStage(id);
  } catch {
    return json(502, { error: CHAIN_READ_FAILED });
  }
  // DISPUTED is excluded: a plain claim there would hand the disputer's
  // bond to the creator; the signer's ruling settles it
  if (stage === "DISPUTED") {
    return json(409, { error: "this pot is disputed — awaiting the signer's ruling" });
  }
  if (stage !== "NONE") {
    return json(409, { error: "this pot has a milestone proposal in flight — it settles through finalize and claim" });
  }

  let owner: Awaited<ReturnType<typeof checkHandleOwner>>;
  try {
    owner = await checkHandleOwner(account.wallet, pot.handleHash);
  } catch {
    return json(502, { error: CHAIN_READ_FAILED });
  }
  if (!owner.ok) return json(403, { error: owner.error });

  const signerPk = process.env.SIGNER_PK as `0x${string}` | undefined;
  if (!signerPk) return json(503, { error: "claim signer not configured: set SIGNER_PK" });

  const escrow = getEscrowAddress();
  const auth = {
    giftId: id,
    handleHash: pot.handleHash,
    recipient: account.wallet,
    milestoneHash: pot.milestoneHash,
    deadline: BigInt(Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS),
  };
  let signature: `0x${string}`;
  try {
    signature = await signVoucher(auth, eip712Domain(escrow, getChainId()), signerPk);
  } catch {
    return json(500, { error: "voucher signing failed" });
  }

  const relayer = await requireRelayer();
  if (relayer instanceof Response) return relayer;
  try {
    const data = encodeClaimPot(id, auth, signature);
    const txHash = await relayer.send(withBuilderCode({ to: escrow, data }));
    await relayer.waitForSuccess(txHash);
    return json(200, { txHash, recipient: account.wallet, mode: "privy" });
  } catch (e) {
    return json(500, { error: `claim failed: ${relayFailureMessage(e)}` });
  }
}

/** Verified-owner path: ownership check, signed voucher, relayed claim. */
async function claimAsOwner(request: Request, body: ClaimBody): Promise<Response> {
  const { giftId: rawGiftId } = body;
  if (!rawGiftId) return json(400, { error: "giftId is required" });
  if (typeof rawGiftId !== "string" || !BYTES32.test(rawGiftId)) {
    return json(400, { error: "giftId must be a 32-byte hex id" });
  }
  const giftId = rawGiftId.toLowerCase();
  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  let gift: Gift;
  try {
    gift = await readGift(giftId as `0x${string}`);
  } catch {
    return json(502, { error: CHAIN_READ_FAILED });
  }
  if (gift.sender.toLowerCase() === ZERO_ADDRESS) {
    return json(404, { error: `unknown gift id ${giftId}` });
  }
  const unclaimable = claimBlock(gift);
  if (unclaimable) return json(409, { error: unclaimable });

  let owner: Awaited<ReturnType<typeof checkHandleOwner>>;
  try {
    owner = await checkHandleOwner(account.wallet, gift.handleHash);
  } catch {
    return json(502, { error: CHAIN_READ_FAILED });
  }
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
  if (!BYTES32.test(giftId)) return json(400, { error: "giftId must be a 32-byte hex id" });

  let gift: Gift;
  try {
    gift = await readGift(giftId as `0x${string}`);
  } catch {
    return json(502, { error: CHAIN_READ_FAILED });
  }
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
  } catch {
    return json(500, { error: "voucher signing failed" });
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
