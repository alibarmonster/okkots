// Session tests: with no app id the hook falls back to the dev stand-in;
// with a bridged Privy session it reads the linked email, the embedded
// wallet and the registry username. No Privy SDK is loaded — the provider
// bridge is what production exercises.
import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Providers } from "../app/providers";
import {
  buildPrivySession,
  devSession,
  SessionContext,
  useFaucetOnFreshLogin,
  useResolvedUsername,
  useSession,
  type PrivyState,
} from "../lib/session";
import type { TypedDataPayload } from "../lib/typed-data";

const W = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" as const;
const EMAIL = { type: "email", address: "kai@example.com" };
const WALLET = { type: "wallet", walletClientType: "privy", address: W };

const PAYLOAD = {
  domain: { name: "OkkotsNames", version: "1", chainId: 84532, verifyingContract: W },
  types: {},
  primaryType: "Register",
  message: {},
} as TypedDataPayload;

function privyState(over: Partial<PrivyState> = {}): PrivyState {
  return {
    ready: true,
    authenticated: true,
    user: { linkedAccounts: [EMAIL, WALLET] },
    login: () => {},
    logout: async () => {},
    getAccessToken: async () => "token",
    ...over,
  };
}

describe("useSession", () => {
  it("falls back to the dev session with no app id", async () => {
    const session = renderHook(() => useSession()).result.current;
    expect(session.mode).toBe("dev");
    expect(session.ready).toBe(true);
    expect(session.user).toBeNull();
    expect(await session.getAccessToken()).toBeUndefined();
  });

  it("email + embedded wallet makes a signed-in user carrying the resolved username", async () => {
    const refresh = async () => {};
    const privy = buildPrivySession(privyState(), { username: "kai", usernameReady: true, refresh });
    const session = renderHook(() => useSession(), {
      wrapper: ({ children }) => <SessionContext.Provider value={privy}>{children}</SessionContext.Provider>,
    }).result.current;
    expect(session.mode).toBe("privy");
    expect(session.authenticated).toBe(true);
    expect(session.user).toEqual({ wallet: W, username: "kai" });
    expect(session.usernameReady).toBe(true);
    await expect(session.getAccessToken()).resolves.toBe("token");
  });

  it("email without a wallet yet is authenticated with no user, and login() does nothing", async () => {
    const login = vi.fn();
    const logout = vi.fn(async () => {});
    const session = buildPrivySession(privyState({ user: { linkedAccounts: [EMAIL] }, login, logout }));
    expect(session.authenticated).toBe(true);
    expect(session.user).toBeNull();
    await session.login();
    expect(login).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });
});

describe("stale session without an email", () => {
  const stale = (calls: string[], authenticated: boolean, stillAuthenticated: () => boolean = () => false) =>
    buildPrivySession(
      privyState({
        authenticated,
        isAuthenticated: stillAuthenticated,
        user: authenticated ? { linkedAccounts: [{ type: "twitter_oauth", username: "x" }] } : null,
        login: vi.fn(() => {
          calls.push("login");
        }),
        logout: vi.fn(async () => {
          calls.push("logout");
        }),
      }),
    );

  it("counts as signed out", () => {
    const session = stale([], true);
    expect(session.authenticated).toBe(false);
    expect(session.user).toBeNull();
  });

  it("a stale session without an email counts as signed out and login() logs out, waits, then logs in", async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      let loggedOut = false;
      const done = stale(calls, true, () => !loggedOut).login();
      await vi.advanceTimersByTimeAsync(100);
      expect(calls).toEqual(["logout"]);
      loggedOut = true;
      await vi.advanceTimersByTimeAsync(100);
      await done;
      expect(calls).toEqual(["logout", "login"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not log in when privy never settles within the bound", async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const done = stale(calls, true, () => true).login();
      await vi.advanceTimersByTimeAsync(2500);
      await done;
      expect(calls).toEqual(["logout"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs in without logging out when unauthenticated", async () => {
    const calls: string[] = [];
    await stale(calls, false).login();
    expect(calls).toEqual(["login"]);
  });
});

describe("signTypedData", () => {
  it("forwards the payload and the embedded wallet address", async () => {
    const sign = vi.fn(async () => "0xsig" as const);
    const session = buildPrivySession(privyState({ signTypedData: sign }));
    await expect(session.signTypedData(PAYLOAD)).resolves.toBe("0xsig");
    expect(sign).toHaveBeenCalledWith(PAYLOAD, W);
  });

  it("rejects in dev mode", async () => {
    await expect(devSession().signTypedData(PAYLOAD)).rejects.toThrow("sign in first");
  });

  it("rejects without a wallet", async () => {
    const session = buildPrivySession(privyState({ user: { linkedAccounts: [EMAIL] }, signTypedData: vi.fn() }));
    await expect(session.signTypedData(PAYLOAD)).rejects.toThrow("sign in first");
  });
});

describe("useResolvedUsername", () => {
  it("resolves, reports ready, and refresh re-resolves", async () => {
    const resolve = vi.fn(async () => "kai");
    const { result } = renderHook(() => useResolvedUsername(W, resolve));
    expect(result.current.usernameReady).toBe(false);
    await act(async () => {});
    expect(result.current).toMatchObject({ username: "kai", usernameReady: true });
    expect(resolve).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.refresh();
    });
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it("with no wallet is ready with no username", () => {
    const resolve = vi.fn(async () => "kai");
    const { result } = renderHook(() => useResolvedUsername(undefined, resolve));
    expect(result.current.usernameReady).toBe(true);
    expect(result.current.username).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("treats a resolver error as no username, ready", async () => {
    const resolve = vi.fn(async () => {
      throw new Error("rpc down");
    });
    const { result } = renderHook(() => useResolvedUsername(W, resolve));
    await act(async () => {});
    expect(result.current.usernameReady).toBe(true);
    expect(result.current.username).toBeUndefined();
  });
});

describe("useFaucetOnFreshLogin", () => {
  it("waits for the wallet and fires once", () => {
    const request = vi.fn(async () => ({}));
    const { rerender } = renderHook(
      ({ fresh, wallet }: { fresh: boolean; wallet: `0x${string}` | undefined }) =>
        useFaucetOnFreshLogin(fresh, wallet, request),
      { initialProps: { fresh: true, wallet: undefined as `0x${string}` | undefined } },
    );
    expect(request).not.toHaveBeenCalled();
    rerender({ fresh: true, wallet: W });
    rerender({ fresh: true, wallet: W });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("never fires when the login is not fresh", () => {
    const request = vi.fn(async () => ({}));
    renderHook(() => useFaucetOnFreshLogin(false, W, request));
    expect(request).not.toHaveBeenCalled();
  });
});

describe("Providers", () => {
  it("renders children unchanged when Privy is unconfigured", () => {
    render(
      <Providers>
        <p>child content</p>
      </Providers>,
    );
    expect(screen.getByText("child content")).toBeDefined();
  });
});

describe("devSession", () => {
  it("is labelled dev, has no user and no token", async () => {
    const session = devSession();
    expect(session.mode).toBe("dev");
    expect(session.user).toBeNull();
    expect(session.authenticated).toBe(false);
    expect(session.usernameReady).toBe(true);
    await expect(session.getAccessToken()).resolves.toBeUndefined();
    await expect(session.login()).resolves.toBeUndefined();
  });
});
