// One session API for every page: in privy mode the identity is the
// signed-in email account plus its embedded wallet (read from Privy's user
// object) and the username registered for that wallet; in dev mode there is
// no identity at all. Only this module and app/providers.tsx may import
// @privy-io/react-auth, and this module deliberately does not: the provider
// bridges Privy's state in through SessionContext, so the hook is safe to
// call in both modes.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";

import { privyAccount } from "./account";
import type { Address } from "./chain";
import { lookupUsername } from "./names";
import type { TypedDataPayload } from "./typed-data";

/** Which identity backs the session: Privy email sign-in or the labelled dev stand-in. */
export type SessionMode = "privy" | "dev";

/** A signed-in account: its embedded wallet and, once registered, its username. */
export interface SessionUser {
  wallet: Address;
  username?: string;
}

/** The single session API every page consumes. */
export interface Session {
  mode: SessionMode;
  /** Privy is ready once its client finished booting; dev is always ready. */
  ready: boolean;
  /** Privy holds a session AND the user has a linked email (stale non-email sessions count as signed out). */
  authenticated: boolean;
  /** authenticated && embedded wallet present; null otherwise (authenticated with no user = wallet still being created). */
  user: SessionUser | null;
  /** True once the username lookup for user.wallet settled; true in dev mode and when signed out. */
  usernameReady: boolean;
  login(): Promise<void>;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | undefined>;
  /** Signs with the embedded wallet; rejects Error("sign in first") in dev mode or without a wallet. */
  signTypedData(payload: TypedDataPayload): Promise<Hex>;
  /** Re-runs the username lookup (after registering). */
  refreshUsername(): Promise<void>;
}

/** Raw Privy state the provider bridges from @privy-io/react-auth. */
export interface PrivyState {
  ready: boolean;
  authenticated: boolean;
  /** Reads the newest authenticated flag, past this render's snapshot. */
  isAuthenticated?: () => boolean;
  user: { linkedAccounts: unknown[] } | null;
  login(): void;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  signTypedData?(payload: TypedDataPayload, address: Address): Promise<Hex>;
}

/** Registry username of the signed-in wallet, as resolved by the provider. */
export interface UsernameState {
  username?: string;
  usernameReady: boolean;
  refresh(): Promise<void>;
}

/**
 * Carries the privy session down from Providers; null when Privy is
 * unconfigured, which is exactly when the dev session takes over.
 */
export const SessionContext = createContext<Session | null>(null);

const LOGOUT_POLL_MS = 50;
const LOGOUT_SETTLE_MS = 2000;

const NO_NAMES: UsernameState = { usernameReady: true, refresh: async () => {} };

/**
 * Maps bridged Privy state onto the session API.
 * @param privy Live Privy state from the provider's `usePrivy` bridge.
 * @param names Resolved username state for the embedded wallet.
 */
export function buildPrivySession(privy: PrivyState, names: UsernameState = NO_NAMES): Session {
  const account = privy.user ? privyAccount(privy.user.linkedAccounts) : {};
  const authenticated = privy.authenticated && account.email !== undefined;
  const wallet = authenticated ? account.wallet : undefined;
  return {
    mode: "privy",
    ready: privy.ready,
    authenticated,
    user: wallet ? { wallet, ...(names.username ? { username: names.username } : {}) } : null,
    usernameReady: wallet ? names.usernameReady : true,
    login: async () => {
      if (authenticated) return;
      // A stale session made before email-only login (X/Twitch) is
      // authenticated yet has no email; Privy's login() refuses while
      // authenticated, so clear it first, then wait (bounded) for Privy's
      // state to show the logout. If it never settles, skip login: the next
      // click works once it has.
      if (privy.authenticated) {
        await privy.logout();
        const deadline = Date.now() + LOGOUT_SETTLE_MS;
        while (privy.isAuthenticated?.()) {
          if (Date.now() >= deadline) return;
          await new Promise((resolve) => setTimeout(resolve, LOGOUT_POLL_MS));
        }
      }
      privy.login();
    },
    logout: () => privy.logout(),
    getAccessToken: async () => (await privy.getAccessToken()) ?? undefined,
    signTypedData: async (payload) => {
      if (!wallet || !privy.signTypedData) throw new Error("sign in first");
      return privy.signTypedData(payload, wallet);
    },
    refreshUsername: () => names.refresh(),
  };
}

/** The labelled dev stand-in: no identity, no token, nothing to sign with. */
export function devSession(): Session {
  return {
    mode: "dev",
    ready: true,
    authenticated: false,
    user: null,
    usernameReady: true,
    login: async () => {},
    logout: async () => {},
    getAccessToken: async () => undefined,
    signTypedData: async () => {
      throw new Error("sign in first");
    },
    refreshUsername: async () => {},
  };
}

/**
 * The one session hook. Reads the bridged Privy session when the
 * provider mounted one, else falls back to the dev stand-in.
 * @returns The active session, whichever mode it is in.
 */
export function useSession(): Session {
  return useContext(SessionContext) ?? devSession();
}

/**
 * Resolves the registry username for a wallet; a failed lookup counts as
 * "no username" so the UI never hangs waiting.
 * @param wallet Embedded wallet, or undefined when signed out.
 * @param resolve Lookup; defaults to the on-chain `lookupUsername`.
 */
export function useResolvedUsername(
  wallet: Address | undefined,
  resolve: (w: Address) => Promise<string | undefined> = lookupUsername,
): UsernameState {
  const [state, setState] = useState<{ wallet?: Address; username?: string; ready: boolean }>({ ready: false });
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;
  const latestWallet = useRef(wallet);
  latestWallet.current = wallet;

  const run = useCallback(async (target: Address) => {
    let username: string | undefined;
    try {
      username = await resolveRef.current(target);
    } catch {
      username = undefined;
    }
    if (latestWallet.current === target) setState({ wallet: target, username, ready: true });
  }, []);

  useEffect(() => {
    if (wallet) void run(wallet);
  }, [wallet, run]);

  const refresh = useCallback(async () => {
    if (latestWallet.current) await run(latestWallet.current);
  }, [run]);

  if (!wallet) return { usernameReady: true, refresh };
  // A stale result for a previous wallet is not ready for this one.
  if (state.wallet !== wallet) return { usernameReady: false, refresh };
  return { username: state.username, usernameReady: state.ready, refresh };
}

/**
 * Calls `request` exactly once per fresh-login episode, as soon as the
 * embedded wallet exists; resets when `fresh` goes false.
 * @param fresh True right after a first sign-in.
 * @param wallet Embedded wallet, once created.
 * @param request The one-time action (the faucet call).
 */
export function useFaucetOnFreshLogin(
  fresh: boolean,
  wallet: Address | undefined,
  request: () => Promise<unknown>,
): void {
  const fired = useRef(false);
  const requestRef = useRef(request);
  requestRef.current = request;
  useEffect(() => {
    if (!fresh) {
      fired.current = false;
      return;
    }
    if (!wallet || fired.current) return;
    fired.current = true;
    void requestRef.current().catch(() => {});
  }, [fresh, wallet]);
}
