// Verifies a Privy access token and resolves the caller's embedded wallet
// and email server-side. The wallet always comes from the verified Privy
// user record, never from the request body.
import { type Address } from "../chain";
import { privyAccount } from "../account";

export interface VerifiedAccount {
  userId: string;
  wallet: Address;
  email?: string;
  customMetadata: Record<string, string | number | boolean>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** True when both the Privy app id and secret are set. */
export function privyConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);
}

/** True when exactly one of the Privy app id and secret is set (a broken deploy). */
export function privyPartiallyConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID) !== Boolean(process.env.PRIVY_APP_SECRET);
}

/** Bearer token from an Authorization header, if any. */
export function bearerToken(header: string | null): string | undefined {
  return header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() || undefined : undefined;
}

async function privyClient() {
  const { PrivyClient } = await import("@privy-io/server-auth");
  return new PrivyClient(process.env.NEXT_PUBLIC_PRIVY_APP_ID as string, process.env.PRIVY_APP_SECRET as string);
}

/**
 * Verifies the request's Privy bearer token.
 * @returns The verified account, or a 401/403/503 Response.
 */
export async function verifyAccount(request: Request): Promise<VerifiedAccount | Response> {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return json(401, { error: "sign in first: missing access token" });
  if (!privyConfigured()) {
    return json(503, { error: "privy not configured: set NEXT_PUBLIC_PRIVY_APP_ID and PRIVY_APP_SECRET" });
  }
  let userId: string;
  let linkedAccounts: unknown[];
  let customMetadata: Record<string, string | number | boolean>;
  try {
    const privy = await privyClient();
    const claims = await privy.verifyAuthToken(token);
    const user = await privy.getUserById(claims.userId);
    userId = claims.userId;
    linkedAccounts = user.linkedAccounts;
    customMetadata = (user.customMetadata ?? {}) as Record<string, string | number | boolean>;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return json(401, { error: `invalid privy access token: ${message}` });
  }
  const { wallet, email } = privyAccount(linkedAccounts);
  if (!wallet) {
    return json(403, { error: "your account has no embedded wallet yet — try again in a moment" });
  }
  return { userId, wallet, email, customMetadata };
}

/** Replaces the user's Privy custom metadata. */
export async function setAccountMetadata(
  userId: string,
  metadata: Record<string, string | number | boolean>,
): Promise<void> {
  const privy = await privyClient();
  await privy.setCustomMetadata(userId, metadata);
}
