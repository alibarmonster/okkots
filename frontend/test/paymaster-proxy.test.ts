// F8 paymaster proxy tests: the route keeps the CDP endpoint and the
// sponsorship policy server-side. It fails closed when unconfigured,
// allows only the ERC-7677 pair plus the bundler methods a smart-account
// wallet needs, injects the policy id into the pm_* context without
// letting the caller override it, passes a caller context through, and
// surfaces the upstream JSON-RPC response verbatim with no-store. All
// upstream calls are stubbed; no network is touched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "../app/api/paymaster/route";

const UPSTREAM = "https://api.developer.coinbase.com/rpc/v1/base-sepolia/test-key";
const POLICY = "631528b0-d444-4a9b-a575-40dd3aa4a13a";

const ENTRY_POINT = "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789";
const CHAIN_ID = "0x14a34";

type SentRequest = { url: string; body: Record<string, unknown> };

let sent: SentRequest[];

beforeEach(() => {
  process.env.CDP_PAYMASTER_URL = UPSTREAM;
  process.env.CDP_PAYMASTER_POLICY_ID = POLICY;
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
      sent.push({ url, body: JSON.parse(init.body as string) as Record<string, unknown> });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { paymasterAndData: "0xabc" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CDP_PAYMASTER_URL;
  delete process.env.CDP_PAYMASTER_POLICY_ID;
});

/** One JSON-RPC request against the proxy. */
function rpc(method: string, params?: unknown[]): Promise<Response> {
  return POST(new Request("http://localhost/api/paymaster", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
}

/** ERC-7677 params shape: [userOp, entryPoint, chainId, context?]. */
function pmParams(context?: Record<string, unknown>): unknown[] {
  return [
    { sender: "0xd46e8dd67c5d32be8058bb8eb970870f07244567", callData: "0xdeadbeef" },
    ENTRY_POINT,
    CHAIN_ID,
    context,
  ];
}

describe("paymaster proxy", () => {
  it("fails closed when the paymaster is unconfigured", async () => {
    delete process.env.CDP_PAYMASTER_URL;
    const res = await rpc("pm_getPaymasterStubData", pmParams());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("set CDP_PAYMASTER_URL");
    expect(sent).toHaveLength(0);
  });

  it("injects the policy id into the pm_* context", async () => {
    const res = await rpc("pm_getPaymasterStubData", pmParams());
    expect(res.status).toBe(200);
    expect(sent[0].url).toBe(UPSTREAM);
    const forwarded = sent[0].body.params as unknown[];
    expect(forwarded[3]).toEqual({ policyId: POLICY });
    // and the upstream JSON-RPC answer surfaces verbatim
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { paymasterAndData: "0xabc" } });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("passes a caller context through with the policy added", async () => {
    await rpc("pm_getPaymasterData", pmParams({ hello: "world" }));
    const forwarded = sent[0].body.params as unknown[];
    expect(forwarded[3]).toEqual({ hello: "world", policyId: POLICY });
  });

  it("never lets the caller override the policy id", async () => {
    await rpc("pm_getPaymasterStubData", pmParams({ policyId: "not-my-policy" }));
    const forwarded = sent[0].body.params as unknown[];
    expect(forwarded[3]).toEqual({ policyId: POLICY });
  });

  it("forwards bundler methods the wallet needs without touching params", async () => {
    await rpc("eth_sendUserOperation", ["0xuserop", ENTRY_POINT]);
    expect(sent[0].body.method).toBe("eth_sendUserOperation");
    expect(sent[0].body.params).toEqual(["0xuserop", ENTRY_POINT]);
  });

  it("rejects a method outside the allowlist without calling upstream", async () => {
    const res = await rpc("eth_transfer", ["0xwhoever", "0x1"]);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("not allowed");
    expect(sent).toHaveLength(0);
  });

  it("rejects a non-JSON body as a JSON-RPC parse error", async () => {
    const res = await POST(new Request("http://localhost/api/paymaster", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    }));
    const body = (await res.json()) as { error: { code: number } };
    expect(body.error.code).toBe(-32700);
  });
});
