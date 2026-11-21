// Claim voucher route per Task 32: verifies the dev-session stand-in —
// the body's (platform, handle) must hash to the stored gift's
// handleHash, the only identity this phase has — rejects unknown gift
// ids, signs the EIP-712 ClaimAuth / MilestoneClaimAuth with SIGNER_PK,
// and reports whether a paymaster is configured. With `submit: true` it
// relays the signed claim to CDP_PAYMASTER_URL and surfaces the upstream
// response verbatim instead of faking success.
import { type Address, chain, getEscrowAddress } from "../../../lib/chain";
import { UnlockType, readGift } from "../../../lib/escrow";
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
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * POST /api/claim — signs one claim voucher after verifying the gift
 * exists and the caller's dev session owns it.
 * @param request Body `{giftId, platform, handle, recipient, submit?}`.
 * @returns 200 `{auth, signature, sponsored}`; with `submit` and a
 *          configured paymaster, the upstream relay response instead.
 *          400 on a missing field, 404 on an unknown gift id, 403 on a
 *          dev-session mismatch, 503 when SIGNER_PK or the paymaster is
 *          unset, 500 when signing fails.
 */
export async function POST(request: Request): Promise<Response> {
  let body: ClaimBody;
  try {
    body = (await request.json()) as ClaimBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }
  const { giftId, platform, handle, recipient } = body;
  if (!giftId || !platform || !handle || !recipient) {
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

  const deadline = BigInt(Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS);
  const auth = gift.unlockType === UnlockType.MILESTONE
    ? {
        giftId: giftId as `0x${string}`,
        handleHash: claimedHash,
        recipient: recipient as Address,
        milestoneHash: gift.milestoneHash,
        deadline,
      }
    : { giftId: giftId as `0x${string}`, handleHash: claimedHash, recipient: recipient as Address, deadline };

  let signature: `0x${string}`;
  try {
    signature = await signVoucher(auth, eip712Domain(getEscrowAddress(), chain.id), signerPk);
  } catch (e) {
    return json(500, { error: `voucher signing failed: ${e instanceof Error ? e.message : String(e)}` });
  }

  const paymasterUrl = process.env.CDP_PAYMASTER_URL;
  if (body.submit) {
    if (!paymasterUrl) return json(503, { error: "no paymaster configured: set CDP_PAYMASTER_URL" });
    // ponytail: the relay payload is CDP-agnostic JSON; real ERC-7677
    // pm_execute wiring lands with the AA-wallet phase, and upstream
    // errors surface verbatim rather than being papered over.
    const relay = await fetch(paymasterUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "sponsor-claim", auth, signature }),
    });
    return json(relay.status, { relayed: relay.ok, response: await relay.text() });
  }

  return json(200, {
    auth: { ...auth, deadline: auth.deadline.toString() },
    signature,
    sponsored: Boolean(paymasterUrl),
  } satisfies VoucherResponseBody);
}
