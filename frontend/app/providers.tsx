"use client";
// Privy mount point per Task A: <PrivyProvider> renders only when
// NEXT_PUBLIC_PRIVY_APP_ID is a non-empty string; otherwise the tree is
// unchanged and lib/session runs in its labelled dev mode. This file and
// lib/session.ts are the only places allowed to import @privy-io/react-auth.
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import type { ReactNode } from "react";

import { buildPrivySession, SessionContext } from "../lib/session";

const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";

/** Bridges live Privy state onto the shared session context. */
function PrivySession({ children }: { children: ReactNode }) {
  const privy = usePrivy();
  return <SessionContext.Provider value={buildPrivySession(privy)}>{children}</SessionContext.Provider>;
}

/**
 * Wraps the app tree: Privy when configured, plain children when not.
 * @param children The root layout's tree.
 */
export function Providers({ children }: { children: ReactNode }) {
  if (!privyAppId) return <>{children}</>;
  return (
    <PrivyProvider appId={privyAppId}>
      <PrivySession>{children}</PrivySession>
    </PrivyProvider>
  );
}
