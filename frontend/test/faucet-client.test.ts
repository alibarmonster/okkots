import { afterEach, describe, expect, it, vi } from "vitest";

import { BALANCES_CHANGED_EVENT, requestFaucet } from "../lib/faucet";

function resp(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

afterEach(() => vi.restoreAllMocks());

describe("requestFaucet", () => {
  it("returns granted and announces a balance change", async () => {
    const listener = vi.fn();
    window.addEventListener(BALANCES_CHANGED_EVENT, listener);
    const fetchImpl = resp(200, { txHash: "0xabc", amount: "50000000" });
    const result = await requestFaucet(async () => "tok", fetchImpl);
    window.removeEventListener(BALANCES_CHANGED_EVENT, listener);
    expect(result).toEqual({ status: "granted", txHash: "0xabc" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith("/api/faucet", {
      method: "POST",
      headers: { authorization: "Bearer tok" },
    });
  });

  it("returns already-claimed on 409", async () => {
    expect(await requestFaucet(async () => "tok", resp(409, { error: "x" }))).toEqual({ status: "already-claimed" });
  });

  it("returns the server message on 503", async () => {
    expect(await requestFaucet(async () => "tok", resp(503, { error: "relayer low" }))).toEqual({
      status: "error",
      error: "relayer low",
    });
  });

  it("falls back to an HTTP message when the body has no error", async () => {
    expect(await requestFaucet(async () => "tok", resp(502, {}))).toEqual({
      status: "error",
      error: "faucet failed: HTTP 502",
    });
  });

  it("returns an error instead of throwing on a network failure", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("failed to fetch");
    }) as unknown as typeof fetch;
    expect(await requestFaucet(async () => "tok", fetchImpl)).toEqual({
      status: "error",
      error: "faucet failed: network error",
    });
  });

  it("asks to sign in without a token and does not call fetch", async () => {
    const fetchImpl = resp(200, {});
    expect(await requestFaucet(async () => undefined, fetchImpl)).toEqual({ status: "error", error: "sign in first" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
