"use client";
// Privy mount point per Task A: <PrivyProvider> renders only when
// NEXT_PUBLIC_PRIVY_APP_ID is a non-empty string; otherwise the tree is
// unchanged and lib/session runs in its labelled dev mode. This file and
// lib/session.ts are the only places allowed to import @privy-io/react-auth.
import { PrivyProvider, useLogin, usePrivy } from "@privy-io/react-auth";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { signedInRoute } from "../lib/routing/sign-in";
import { buildPrivySession, SessionContext } from "../lib/session";
import { privyIdentity } from "../lib/voucher";

const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";

/** Bridges live Privy state onto the shared session context. */
function PrivySession({ children }: { children: ReactNode }) {
  const privy = usePrivy();
  const router = useRouter();
  // Fires after the modal login and after an X/Twitch OAuth redirect lands
  // back; the rules for where to go live in lib/routing/sign-in.ts.
  useLogin({
    onComplete: ({ user, wasAlreadyAuthenticated }) => {
      const to = signedInRoute({
        wasAlreadyAuthenticated,
        pathname: window.location.pathname,
        hasIdentity: privyIdentity(user.linkedAccounts) !== null,
      });
      if (to) router.push(to);
    },
  });
  return <SessionContext.Provider value={buildPrivySession(privy)}>{children}</SessionContext.Provider>;
}

/**
 * Wraps the app tree: Privy when configured, plain children when not.
 * @param children The root layout's tree.
 */
export function Providers({ children }: { children: ReactNode }) {
  if (!privyAppId) return <>{children}</>;
  return (
    // X and Twitch only: those are the identities lib/voucher accepts, so any
    // other method would sign in to a session the app treats as logged out.
    <PrivyProvider appId={privyAppId} config={{ loginMethods: ["twitter", "twitch"] }}>
      <PrivySession>{children}</PrivySession>
    </PrivyProvider>
  );
}
