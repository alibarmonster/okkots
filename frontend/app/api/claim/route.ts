// Claim voucher route per Task A: two identity paths, decided by the
// request. A Bearer token is verified with @privy-io/server-auth; the
// linked X/Twitch handle and embedded wallet come from the verified
// user record, never from the body, their handle hash must equal the
// stored gift's, and `recipient` must be that verified wallet. Without a
// token the dev path stands: the body's (platform, handle) must hash to
// the gift's handleHash. Both paths sign the EIP-712 ClaimAuth /
// MilestoneClaimAuth with SIGNER_PK and report their mode; a token
// arriving while Privy is unconfigured gets a 503, not a silent
// downgrade. With `submit: true` the signed claim relays to
// CDP_PAYMASTER_URL and the upstream response surfaces verbatim.
// server-auth loads lazily inside the privy branch so the unconfigured
// dev path never pulls the SDK into the request at all.
import { type Address, chain, getEscrowAddress } from "../../../lib/chain";
import { UnlockType, readGift } from "../../../lib/escrow";
import { eip712Domain, handleHash, privyIdentity, signVoucher } from "../../../lib/voucher";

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

/** Bearer token from the Authorization header, if any. */
function bearerToken(header: string | null): string | undefined {
  return header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() || undefined : undefined;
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
 * @returns 200 `{auth, signature, sponsored, mode}`; with `submit` and a
 *          configured paymaster, the upstream relay response instead.
 *          400 on a missing field, 401 on an invalid token, 403 on an
 *          identity mismatch, 404 on an unknown gift id, 503 when
 *          SIGNER_PK, Privy config or the paymaster is unset, 500 when
 *          signing fails.
 */
export async function POST(request: Request): Promise<Response> {
  let body: ClaimBody;
  try {
    body = (await request.json()) as ClaimBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }
  const { giftId, platform, handle, recipient } = body;
  if (!giftId || !recipient) {
    return json(400, { error: "giftId and recipient are required" });
  }

  const token = bearerToken(request.headers.get("authorization"));
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  const appSecret = process.env.PRIVY_APP_SECRET;

  // Identity resolves before any chain read, so an unconfigured token
  // request fails fast instead of first tripping over the chain.
  let mode: "dev" | "privy";
  let identity: ReturnType<typeof privyIdentity>;
  if (token) {
    mode = "privy";
    if (!appId || !appSecret) {
      return json(503, {
        error:
          "privy not configured: set NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET — refusing to downgrade a token-authenticated request to a dev session",
      });
    }
    try {
      const { PrivyClient } = await import("@privy-io/server-auth");
      const privy = new PrivyClient(appId, appSecret);
      const claims = await privy.verifyAuthToken(token);
      const user = await privy.getUserById(claims.userId);
      identity = privyIdentity(user.linkedAccounts);
    } catch (e) {
      return json(401, { error: `invalid privy access token: ${errorMessage(e)}` });
    }
    if (!identity) {
      return json(403, { error: "your privy account has no linked X or Twitch account" });
    }
  } else {
    mode = "dev";
    if (!platform || !handle) {
      return json(400, { error: "giftId, platform, handle and recipient are required" });
    }
  }

  const gift = await readGift(giftId as `0x${string}`);
  if (gift.sender.toLowerCase() === ZERO_ADDRESS) {
    return json(404, { error: `unknown gift id ${giftId}` });
  }

  let claimedHash: `0x${string}`;
  if (token) {
    claimedHash = handleHash(identity!.platform, identity!.handle);
    if (claimedHash !== gift.handleHash) {
      return json(403, {
        error: `privy session mismatch: (${identity!.platform}, ${identity!.handle}) does not own gift ${giftId}`,
      });
    }
    if (!identity!.wallet || recipient.toLowerCase() !== identity!.wallet.toLowerCase()) {
      return json(403, { error: "recipient does not match the wallet privy verified for your account" });
    }
  } else {
    claimedHash = handleHash(platform!, handle!);
    if (claimedHash !== gift.handleHash) {
      return json(403, { error: `dev session mismatch: (${platform}, ${handle}) does not own gift ${giftId}` });
    }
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
    return json(500, { error: `voucher signing failed: ${errorMessage(e)}` });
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
      body: JSON.stringify({ mode, auth, signature }),
    });
    return json(relay.status, { relayed: relay.ok, response: await relay.text() });
  }

  return json(200, {
    auth: { ...auth, deadline: auth.deadline.toString() },
    signature,
    sponsored: Boolean(paymasterUrl),
    mode,
  } satisfies VoucherResponseBody);
}
