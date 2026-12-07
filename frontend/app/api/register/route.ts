// POST /api/register: gasless username registration. The caller proves
// who they are with a Privy bearer token; the owner is always the verified
// embedded wallet. They also sign the EIP-712 Register message client-side,
// and the relayer submits registerFor, paying gas. The signature is
// checked here first so a bad one never costs the relayer a transaction.
import { recoverAddress } from "viem";

import { findNamesAddress, getChainId } from "../../../lib/chain";
import {
  encodeRegisterFor,
  namesDomain,
  readNameOf,
  readNamesNonce,
  readOwnerOf,
  registerDigest,
} from "../../../lib/names";
import { validateProfile, validateUsername } from "../../../lib/registry";
import { requireRelayer } from "../../../lib/server/relayer";
import { verifyAccount } from "../../../lib/server/privy-account";
import {
  SIGNATURE_EXPIRED_MESSAGE,
  isExpired,
  isSignature,
  parseDeadline,
  relayFailureMessage,
} from "../../../lib/server/revert";

interface RegisterBody {
  name?: string;
  displayName?: string;
  bio?: string;
  deadline?: string;
  signature?: string;
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Contract revert reasons safe to show; anything else stays generic so relayer errors never leak. */
const REVERT_MESSAGES: Record<string, string> = {
  "transaction reverted": "transaction reverted",
  NameTaken: "that username is taken",
  OwnerHasName: "this account already has a username",
  SignatureExpired: "the signature expired, try again",
  InvalidSignature: "invalid signature",
  NameInvalid: "invalid username",
  NameReserved: "that username is reserved",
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
  let body: RegisterBody;
  try {
    body = (await request.json()) as RegisterBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }

  const account = await verifyAccount(request);
  if (account instanceof Response) return account;

  const name = typeof body.name === "string" ? body.name : "";
  const checked = validateUsername(name);
  if (checked.error || checked.handle !== name) {
    return json(400, { error: checked.error ?? "username must be lowercase letters, numbers and underscores" });
  }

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

  let existing: string;
  let currentOwner: string;
  let nonce: bigint;
  try {
    [existing, currentOwner, nonce] = await Promise.all([
      readNameOf(account.wallet),
      readOwnerOf(name),
      readNamesNonce(account.wallet),
    ]);
  } catch {
    return json(503, { error: "could not read the names registry, try again" });
  }
  if (existing) return json(409, { error: `this account already has a username: ${existing}` });
  if (currentOwner.toLowerCase() !== ZERO_ADDRESS) return json(409, { error: `@${name} is taken` });

  let signer: string | undefined;
  try {
    signer = await recoverAddress({
      hash: registerDigest(
        { name, owner: account.wallet, displayName, bio, nonce, deadline },
        namesDomain(names, getChainId()),
      ),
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
      data: encodeRegisterFor({ name, owner: account.wallet, displayName, bio, deadline }, signature),
    });
    await relayer.waitForSuccess(txHash);
    return json(200, { txHash, name });
  } catch (e) {
    return json(500, { error: `registration failed: ${relayFailureMessage(e)}` });
  }
}
