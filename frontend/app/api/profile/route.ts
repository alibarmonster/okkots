// POST /api/profile: gasless profile update for the caller's username.
// The name comes from the chain for the verified Privy wallet, never from
// the body. The caller signs the EIP-712 SetProfile message client-side and
// the relayer submits setProfileFor, paying gas. The signature is checked
// here first so a bad one never costs the relayer a transaction.
import { recoverAddress } from "viem";

import { findNamesAddress, getChainId } from "../../../lib/chain";
import { encodeSetProfileFor, namesDomain, readNameOf, readNamesNonce, setProfileDigest } from "../../../lib/names";
import { validateProfile } from "../../../lib/registry";
import { requireRelayer } from "../../../lib/server/relayer";
import { verifyAccount } from "../../../lib/server/privy-account";
import {
  SIGNATURE_EXPIRED_MESSAGE,
  isExpired,
  isSignature,
  parseDeadline,
  relayFailureMessage,
} from "../../../lib/server/revert";

interface ProfileBody {
  displayName?: string;
  bio?: string;
  deadline?: string;
  signature?: string;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Contract revert reasons safe to show; anything else stays generic so relayer errors never leak. */
const REVERT_MESSAGES: Record<string, string> = {
  "transaction reverted": "transaction reverted",
  NotNameOwner: "you do not own a username",
  SignatureExpired: "the signature expired, try again",
  InvalidSignature: "invalid signature",
  ProfileTooLong: "profile text is too long",
};

function failureMessage(e: unknown): string {
  const text = e instanceof Error ? e.message : "";
  for (const [needle, message] of Object.entries(REVERT_MESSAGES)) {
    if (text.includes(needle)) return message;
  }
  return "the transaction could not be sent";
}

function parseDeadline(raw: unknown): bigint | undefined {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return undefined;
  return BigInt(raw);
}

export async function POST(request: Request): Promise<Response> {
  let body: ProfileBody;
  try {
    body = (await request.json()) as ProfileBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }

  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  const displayName = typeof body.displayName === "string" ? body.displayName : "";
  const bio = typeof body.bio === "string" ? body.bio : "";
  const profileError = validateProfile({ displayName, bio });
  if (profileError) return json(400, { error: profileError });

  const deadline = parseDeadline(body.deadline);
  const signature = typeof body.signature === "string" ? body.signature : "";
  if (deadline === undefined || !isSignature(signature)) {
    return json(400, { error: "deadline and a 65-byte signature are required" });
  }
  if (isExpired(deadline)) return json(400, { error: SIGNATURE_EXPIRED_MESSAGE });

  const names = findNamesAddress();
  if (!names) return json(503, { error: "names registry not configured: set NEXT_PUBLIC_NAMES_ADDRESS" });

  let name: string;
  let nonce: bigint;
  try {
    [name, nonce] = await Promise.all([readNameOf(account.wallet), readNamesNonce(account.wallet)]);
  } catch {
    return json(503, { error: "could not read the names registry, try again" });
  }
  if (!name) return json(409, { error: "register a username first" });

  let signer: string | undefined;
  try {
    signer = await recoverAddress({
      hash: setProfileDigest({ name, displayName, bio, nonce, deadline }, namesDomain(names, getChainId())),
      signature: signature,
    });
  } catch {
    signer = undefined;
  }
  if (!signer || signer.toLowerCase() !== account.wallet.toLowerCase()) {
    return json(403, { error: "signature does not match your account" });
  }

  const relayer = await requireRelayer();
  if (relayer instanceof Response) return relayer;

  try {
    const txHash = await relayer.send({
      to: names,
      data: encodeSetProfileFor({ name, displayName, bio, deadline }, signature),
    });
    await relayer.waitForSuccess(txHash);
    return json(200, { txHash });
  } catch (e) {
    return json(500, { error: `profile update failed: ${relayFailureMessage(e)}` });
  }
}
