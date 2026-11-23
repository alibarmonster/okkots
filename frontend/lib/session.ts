// One session API for every page, per Task A of the frontend pass: in
// privy mode the identity is the signed-in X/Twitch account plus the
// embedded wallet, read from Privy's user object; in dev mode it is the
// routed platform/handle stand-in, labelled by the calling page. Only
// this module and app/providers.tsx may import @privy-io/react-auth, and
// this module deliberately does not: the provider bridges Privy's state
// in through SessionContext, so the hook is safe to call in both modes.
// The Privy identity extraction itself lives in lib/voucher next to the
// handle hash it is verified against, shared with the server claim route.
import { createContext, useContext } from "react";

import type { SessionUser } from "./voucher";
import { privyIdentity } from "./voucher";

/** Which identity backs the session: Privy OAuth or the labelled dev stand-in. */
export type SessionMode = "privy" | "dev";

export type { SessionUser };

/** The single session API every page consumes. */
export interface Session {
  mode: SessionMode;
  /** Privy is ready once its client finished booting; dev is always ready. */
  ready: boolean;
  user: SessionUser | null;
  login(): Promise<void>;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | undefined>;
}

/** Dev stand-in identity: the routed platform/handle, unverified. */
export interface DevIdentity {
  platform: string;
  handle: string;
}

/** Raw Privy state the provider bridges from @privy-io/react-auth. */
export interface PrivyState {
  ready: boolean;
  user: { linkedAccounts: unknown[] } | null;
  login(): void;
  logout(): Promise<void>;
  getAccessToken(): Promise<string | null>;
}

/**
 * Carries the privy session down from Providers; null when Privy is
 * unconfigured, which is exactly when the dev session takes over.
 */
export const SessionContext = createContext<Session | null>(null);

/**
 * Maps bridged Privy state onto the session API.
 * @param privy Live Privy state from the provider's `usePrivy` bridge.
 */
export function buildPrivySession(privy: PrivyState): Session {
  return {
    mode: "privy",
    ready: privy.ready,
    user: privy.user ? privyIdentity(privy.user.linkedAccounts) : null,
    login: async () => privy.login(),
    logout: () => privy.logout(),
    getAccessToken: async () => (await privy.getAccessToken()) ?? undefined,
  };
}

/**
 * The labelled dev stand-in: identity is whatever the page routed in,
 * never verified, and no access token exists.
 * @param dev Routed platform/handle, when the page has one.
 */
export function devSession(dev?: DevIdentity): Session {
  return {
    mode: "dev",
    ready: true,
    user: dev && dev.platform && dev.handle ? { platform: dev.platform, handle: dev.handle } : null,
    login: async () => {},
    logout: async () => {},
    getAccessToken: async () => undefined,
  };
}

/**
 * The one session hook. Reads the bridged Privy session when the
 * provider mounted one, else falls back to the dev stand-in.
 * @param dev Routed platform/handle the dev mode reports as the user.
 * @returns The active session, whichever mode it is in.
 */
export function useSession(dev?: DevIdentity): Session {
  return useContext(SessionContext) ?? devSession(dev);
}
