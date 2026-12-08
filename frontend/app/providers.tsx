"use client";
// Privy mount point: <PrivyProvider> renders only when
// NEXT_PUBLIC_PRIVY_APP_ID is a non-empty string; otherwise the tree is
// unchanged and lib/session runs in its labelled dev mode. This file and
// lib/session.ts are the only places allowed to import @privy-io/react-auth.
import { PrivyProvider, useLogin, usePrivy, useSignTypedData } from "@privy-io/react-auth";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import type { Hex } from "viem";

import { privyAccount } from "../lib/account";
import { appChain } from "../lib/chain";
import { requestFaucet } from "../lib/faucet";
import { signedInRoute } from "../lib/routing/sign-in";
import {
  buildPrivySession,
  SessionContext,
  useFaucetOnFreshLogin,
  useResolvedUsername,
} from "../lib/session";

const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";

/** Bridges live Privy state onto the shared session context. */
function PrivySession({ children }: { children: ReactNode }) {
  const privy = usePrivy();
  const { signTypedData } = useSignTypedData();
  const router = useRouter();
  const [fresh, setFresh] = useState(false);
  // Privy's login() closes over the render it came from and refuses while that
  // render still saw a user; the session's self-healing login runs after a
  // logout, so it must call the newest one.
  const latest = useRef(privy);
  latest.current = privy;
  // Fires after the modal login; the rules for where to go live in
  // lib/routing/sign-in.ts. A first sign-in also earns the one-time faucet.
  useLogin({
    onComplete: ({ wasAlreadyAuthenticated }) => {
      const to = signedInRoute({ wasAlreadyAuthenticated, pathname: window.location.pathname });
      if (to) router.push(to);
      if (!wasAlreadyAuthenticated) setFresh(true);
    },
  });
  const account = privy.authenticated && privy.user ? privyAccount(privy.user.linkedAccounts) : {};
  const wallet = account.email ? account.wallet : undefined;
  const names = useResolvedUsername(wallet);
  useFaucetOnFreshLogin(fresh, wallet, () => {
    setFresh(false);
    return requestFaucet(async () => (await latest.current.getAccessToken()) ?? undefined);
  });
  return (
    <SessionContext.Provider
      value={buildPrivySession(
        {
          ...privy,
          login: () => latest.current.login(),
          isAuthenticated: () => latest.current.authenticated,
          signTypedData: async (payload, address) =>
            (await signTypedData(payload as never, { address, uiOptions: { showWalletUIs: false } })).signature as Hex,
        },
        names,
      )}
    >
      {children}
    </SessionContext.Provider>
  );
}

/**
 * Wraps the app tree: Privy when configured, plain children when not.
 * @param children The root layout's tree.
 */
export function Providers({ children }: { children: ReactNode }) {
  if (!privyAppId) return <>{children}</>;
  return (
    <PrivyProvider
      appId={privyAppId}
      config={{
        loginMethods: ["email"],
        embeddedWallets: { ethereum: { createOnLogin: "all-users" }, showWalletUIs: false },
        defaultChain: appChain(),
        supportedChains: [appChain()],
        appearance: { theme: "light", accentColor: "#e0115f", landingHeader: "Sign in to okkots" },
      }}
    >
      <PrivySession>{children}</PrivySession>
    </PrivyProvider>
  );
}
